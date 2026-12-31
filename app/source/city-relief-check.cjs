'use strict';
// Exercise the real Terrarium upload and vertex-uniform path on a synthetic
// non-planar height field. No WebGL context, worker or network required.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=['atmosphere','street-props','city-mesh','city-draw'].map(name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8')).join('\n');
const {cityRiverCells,cityRiverWork,levelCityRivers,cityOutliers,citySurfaceSamples,cityTerrainNodes}=Function(source+
  ';return {cityRiverCells,cityRiverWork,levelCityRivers,cityOutliers,citySurfaceSamples,cityTerrainNodes}')();
{
  const size=640,image=new Uint8Array(size*size*4);
  const water=(x,y,rgb)=>{
    for(let j=0;j<10;j++)for(let i=0;i<10;i++)
      image.set(rgb,4*((y*10+j)*size+x*10+i));
  };
  water(1,1,[24,69,99,0]); // transparent sea
  water(2,1,[51,58,67,128]); // bridge
  water(63,1,[57,103,121,128]);
  assert.deepEqual([...cityRiverCells(image,size)],[127]);
  // The river crosses a tile border. The last two samples on the east
  // bank mix water and terrain, while a second pond is much higher.
  const samples=new Float32Array(192*192).fill(201),nodes=new Float32Array(193*193).fill(200);
  const tiles=[{x:8,y:5,riverCells:cityRiverCells(image,size)},{x:9,y:5,riverCells:[64,65,66,68,69]}];
  samples.set([187,187,190,195,201,197,197],192+63);
  const work=cityRiverWork();
  levelCityRivers(nodes,samples,tiles,8,5,work);
  for(const row of [193,386]){
    assert.deepEqual([...nodes.slice(row+62,row+72)],[200,187,187,187,187,187,197,197,197,200]);
  }
  nodes.fill(200);
  levelCityRivers(nodes,samples,tiles.slice(1),8,5,work);
  assert.equal(nodes[193+63],200,'no stale water after tile eviction');
}
// Test the actual worker packing with sea, bank, inland water and road.
// Transparent RGB must survive bilinear filtering without a black fringe.
const worker=fs.readFileSync(__dirname+'/../city-worker.js','utf8');
const {palette,roadLights,riverEdges,streetProps,buildingGroups,finish,markRoad}=Function(worker.replace('self.onmessage=', 'return {palette,roadLights,riverEdges,streetProps,buildingGroups,finish,markRoad};self.onmessage=')+';return cityWorker()')();
{
  const samples=new Float32Array(192*192).fill(100);
  const roadCells=new Uint32Array(128),bridgeCells=new Uint32Array(128);
  markRoad(roadCells,[0,12.5/64],[1,12.5/64]);
  markRoad(bridgeCells,[.5,12.5/64],[.6,12.5/64]);
  const tiles=[{x:6,y:9,counts:{roadCells,bridgeCells},riverCells:[64*20+31]}];
  const row=192*12,wet=192*20+31;
  samples[row+63]=155;samples[row+4]=55;samples[wet]=60;
  samples[row+33]=150;samples[row+24]=samples[row+25]=152;
  samples[row+47]=150;samples[row+48]=106;
  samples[row+192*28]=230;samples[192*40+44]=170;
  const raw=samples.slice(),outliers=cityOutliers(samples);
  assert.equal(citySurfaceSamples(samples,outliers,[],6,9),samples);
  const clean=citySurfaceSamples(samples,outliers,tiles,6,9);
  assert.deepEqual(samples,raw,'late geometry cannot mutate the DEM');
  raw[row+63]=raw[row+4]=raw[wet]=100;
  assert.deepEqual(clean,raw,'repair isolated road and water samples only, preserving bridges and slopes');
}
{
  // A road along a diagonal bank crosses the tile seam at x=64.
  // Sample the same triangles that carry the asphalt and the eye.
  const work=cityRiverWork();
  const samples=new Float32Array(192*192).fill(100);
  const tiles=[0,1].map(x=>{
    const riverCells=[],roadCells=new Uint32Array(128);
    for(let i=0;i<64;i++)for(let y=0;y<64;y++){
      const sum=x*64+i+y;
      if(sum>=79&&sum<=82)riverCells.push(y*64+i);
    }
    markRoad(roadCells,[55/64-x,23.9/64],[73/64-x,5.9/64]);
    return {x,y:0,riverCells,counts:{roadCells}};
  });
  const raw=Float32Array.from({length:193*193},(_,i)=>100+Math.max(0,81-i%193-Math.floor(i/193))*6);
  function run(tiles){
    const field=raw.slice();
    levelCityRivers(field,samples,tiles,0,0,work);
    return field;
  }
  function maxStep(field){
    let prev,step=0;
    for(let k=0;k<=112;k++){
      const x=57+k/8,y=78.9-x,i=Math.floor(y)*193+Math.floor(x),u=x%1,v=y%1;
      const z=field[i]*(1-Math.max(u,v))+field[i+194]*Math.min(u,v)+field[i+(u>v?1:193)]*Math.abs(u-v);
      if(k)step=Math.max(step,Math.abs(z-prev));
      prev=z;
    }
    return step;
  }
  const ungraded=run(tiles.map(({counts,...t})=>t)),graded=run(tiles);
  assert.equal(maxStep(ungraded),2.25,'the fixture must expose the sawtooth along the road');
  assert(maxStep(graded)<.5,'no sharp steps at the shared diagonal bank');
  assert.deepEqual(run([...tiles].reverse()),graded,'loading order must not affect the seam');
  for(let i=0;i<graded.length;i++){
    const sum=i%193+Math.floor(i/193);
    if(sum>=79||sum<74)assert.equal(graded[i],ungraded[i],'river and remote slope must stay fixed');
  }
  const seam=14*193+64;
  assert(graded[seam]<ungraded[seam]);
  const bridge=tiles[1].counts.bridgeCells=new Uint32Array(128);
  markRoad(bridge,[.2/64,14.2/64],[.2/64,20/64]);
  assert.equal(run(tiles)[seam],ungraded[seam],'bridge joint wins over the adjacent road');
  assert.deepEqual(run(tiles.map(t=>({...t,riverCells:[]}))),raw,'no grading left after river eviction');
}
{
  // The post grid is larger than the wet cell grid. Leave just one dry
  // corner to be graded after every other vertex has been queued.
  const work=cityRiverWork();
  const samples=new Float32Array(192*192).fill(100);
  const nodes=new Float32Array(193*193).fill(200);
  const wet=Uint16Array.from({length:4096},(_,i)=>i);
  const roadCells=new Uint32Array(128).fill(0xffffffff);
  const tiles=Array.from({length:9},(_,i)=>({x:i%3,y:Math.floor(i/3),
    riverCells:i===8?wet.subarray(0,4095):wet,counts:{roadCells}}));
  levelCityRivers(nodes,samples,tiles,0,0,work);
  assert(nodes.subarray(0,-1).every(z=>z===100));
  assert.equal(nodes.at(-1),101,'the last dry corner still receives the cut');
  const bridge=tiles[8].counts.bridgeCells=new Uint32Array(128);
  bridge[127]=0x80000000;
  nodes.fill(200);
  levelCityRivers(nodes,samples,tiles.reverse(),0,0,work);
  assert.equal(nodes.at(-1),200,'a late bridge protects the corner on the same scratch plane');
}
{
  // The ramp has independent east and south slopes. Its first and last
  // posts duplicate the nearest sample, including both axes at corners.
  const ramp=Float32Array.from({length:192*192},(_,i)=>i/8-2000);
  const nodes=new Float32Array(193*193);
  assert.equal(cityTerrainNodes(nodes,ramp,[],[],0,0),undefined,'dry terrain needs no river storage');
  const center=p=>Math.max(0,Math.min(191,p-.5));
  for(const y of [0,1,64,128,191,192])for(const x of [0,1,64,128,191,192]){
    assert.equal(nodes[193*y+x],(192*center(y)+center(x))/8-2000);
  }
}
{
  const samples=new Float32Array(192*192).fill(100);
  samples[192*5+5]=180;
  samples.fill(80,192*10+2,192*10+4);
  const outliers=cityOutliers(samples),nodes=new Float32Array(193*193);
  const roadCells=new Uint32Array(128),tile={x:0,y:0,counts:{roadCells},riverCells:[642,643]};
  let work=cityRiverWork();
  const refresh=()=>{work=cityTerrainNodes(nodes,samples,outliers,[tile],0,0,work)};
  const road=193*5+5,bank=193*10+2;
  const {posts,marks,original}=work;
  assert.equal(posts.buffer,work.a.buffer);
  assert.equal(marks.buffer,work.a.buffer);
  assert.equal(marks.byteOffset,posts.byteLength);
  refresh();
  assert.equal(nodes[road],120);assert.equal(nodes[bank],80);
  assert.equal(work.base.buffer,work.b.buffer,'reuse the propagation storage');
  const initial=nodes.slice();
  delete tile.riverCells;refresh();
  assert.equal(nodes[bank],95,'eviction restores the uncut bank');
  tile.riverCells=[642,643];refresh();
  assert.deepEqual(nodes,initial);
  roadCells[10]=1<<5;refresh();
  assert.equal(nodes[road],100,'a new road repairs the isolated return');
  tile.counts.bridgeCells=roadCells.slice();refresh();
  assert.deepEqual(nodes,initial,'a bridge must not reuse the repaired surface');
  assert.equal(work.posts,posts);
  assert.equal(work.marks,marks);
  assert.equal(work.original,original);

  // The actual stream callback overwrites its DEM buffer in place.
  // A plateau arriving after a fallback must replace every cached post.
  let heights,uploaded;
  const gl={activeTexture(){},bindTexture(){},texSubImage3D(...args){uploaded=args.at(-1)}};
  const make=Function('mapEngines','cityStream',source+';return createDistricts')(
    new Map([[gl,{}]]),(_accept,_discard,refresh)=>{heights=refresh;return {tiles:[tile]}});
  make(gl);
  const pixels=new Uint8Array(192*192*4);
  for(const z of [0,256,0]){
    for(let i=0;i<pixels.length;i+=4)pixels[i]=128+z/256;
    heights(pixels);
    assert(uploaded.every(v=>v===z),'the same window received a new DEM');
  }
}
{
  const needs=Function(source+';return cityRoadTerrain')();
  const tile={x:7,y:10},roadCells=new Uint32Array(128).fill(0xffffffff);
  const changed=(tiles,outliers=[],counts={roadCells})=>needs(tile,counts,tiles,6,9,outliers);
  assert(!changed([], [{x:63,y:64}]),'an outlier in a different tile cannot depend on this road');
  assert(changed([], [{x:64,y:64}]),'retain local DEM repair');
  assert(needs(tile,{roadCells},[],7,9,[{x:63,y:64}]),'rebase the same tile after an eastward pan');
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
    if(!dx&&!dy)continue;
    const edge=(d,n)=>d<0?63-n:d>0?n:32;
    const wet=n=>[{x:tile.x+dx,y:tile.y+dy,riverCells:[64*edge(dy,n)+edge(dx,n)]}];
    assert(changed(wet(3)),'a shared post, two graded posts and a shoulder');
    assert(changed(wet(3),[],{bridgeCells:roadCells}),'bridge mask can protect a joint');
    assert(!changed(wet(4)),'skip distant banks');
    assert(!changed(wet(0),[],{}),'a dry tile with no roads has no grading work');
  }
}
{
  const file=fs.readFileSync(__dirname+'/../terrain/city/14/4824/6159.trees');
  assert.equal(file.byteLength,3858*5);
  const survey=Uint8Array.from(file).buffer;
  const points=streetProps({roads:[]},null,1854,512,4824,6159,[],survey);
  assert(points.length/4>3800&&points.length/4<3858);
  assert.equal(points[0],file.readUInt16LE(0)/65536);
  assert.equal(points[1],file.readUInt16LE(2)/65536);
  assert(Math.abs(points[2]-Math.min(18,2+2.25*Math.sqrt(file[4])))<.00001);
  const pack=new DataView(new ArrayBuffer(25));
  for(const [i,x] of [.1,.2,.3,.4,.401].entries()){
    pack.setUint16(i*5,Math.round(x*65536),true);
    pack.setUint16(i*5+2,32768,true);pack.setUint8(i*5+4,16);
  }
  const box=x=>({rings:[[[x-.01,.45],[x+.01,.45],[x+.01,.55],[x-.01,.55]]]});
  const obstacles={roads:[{path:[[.103,0],[.103,1]],width:8}],buildings:[box(.208)],
    areas:[{kind:'water',...box(.3)}]};
  const kept=streetProps(obstacles,null,1000,512,1,1,[],pack.buffer);
  assert.equal(kept.length,4,'keep one trunk clear of walls, roads and water');
  assert(Math.abs(kept[0]-.4)<.00001);
  const kerb=streetProps({roads:[{path:[[.105,0],[.105,1]],width:8}]},null,1000,512,1,1,[],pack.buffer);
  assert(Math.abs(kerb[0]-.1)<.00001,'a crown above the roadway must not erase a kerbside trunk');
  function grove(size,mask,measured){
    const paint=new Uint8ClampedArray(size*size*4);
    for(let i=0;i<paint.length;i+=4)paint.set([66,102,71,255],i);
    if(mask)paint.fill(0,0,size*size);
    return finish(paint,400,size,14,4824,6159,null,measured);
  }
  const full=grove(512,false);
  assert.deepEqual(grove(768,false),full,'tree positions must not follow raster resolution');
  const clipped=grove(512,true);
  assert(clipped.length<full.length);
  const interior=roots=>roots.filter((_,i)=>roots[(i&~3)+1]>.27);
  assert.deepEqual(interior(clipped),interior(full),'a masked row cannot move the next row');
  const mixed=grove(512,false,kept);
  assert.deepEqual(mixed.slice(0,4),kept);
  for(let i=4;i<mixed.length;i+=4)assert(Math.hypot(mixed[i]-kept[0],mixed[i+1]-kept[1])*400>=3);
}
{
  // Straight 9 m road with a driveway crossing between its two vertices.
  // Bright alpha samples lie on the right, poles just behind that kerb.
  const road={kind:'secondary',path:[[0,.5],[1,.5]],width:9};
  const crossing={kind:'service',path:[[.5,0],[.5,1]],width:4};
  const box=x=>({rings:[[[x-.02,.47],[x+.02,.47],[x+.02,.53],[x-.02,.53]]]});
  const data={roads:[road,crossing],buildings:[box(.2)],areas:[{...box(.4),kind:'water'}],
    rivers:[{width:4,path:[[.72,0],[.72,1]]}]};
  const size=512,pixels=new Uint8ClampedArray(size*size*4).fill(255),lamps=[];
  assert.equal(roadLights(pixels,data.roads,1000,size,data,lamps),true,'lamps preserve full coverage');
  const scatter=()=>streetProps(data,pixels,1000,size,1,1,lamps);
  const props=scatter();
  assert(props instanceof Float32Array);
  assert.deepEqual(scatter(),props,'repeatable positions and paint seeds');
  data.roads.unshift({kind:'path',path:[[.1,.9],[.7,.9]],width:1.5});
  assert.deepEqual(scatter(),props,'an unrelated footpath reshuffled parked cars');
  data.roads.shift();
  let cars=0,poles=0;
  for(let i=0;i<props.length;i+=4){
    const x=props[i]*1000,y=props[i+1]*1000,a=props[i+2],seed=props[i+3];
    assert(x>=3&&x<=997&&Math.abs(x-500)>6&&Math.abs(x-720)>6);
    assert(Math.abs(x-200)>20.6&&Math.abs(x-400)>20.6);
    if(seed>=2){
      poles++;
      assert(seed<=3&&Math.abs(y-505)<.001&&a===0);
      assert(lamps.some(p=>p.road===road&&Math.abs(p.x-x)<.001));
      const pixel=Math.floor(y*size/1000)*size+Math.floor(x*size/1000);
      assert(pixels[4*pixel+3]>128,'pole is inside its baked light pool');
    }else{
      cars++;
      assert(seed>=0&&seed<=1&&Math.abs(Math.abs(y-500)-3.34)<.001);
      assert(Math.cos(a)*(y-500)>3,'cars follow their side of the road');
    }
    for(let j=0;j<i;j+=4){
      const d=Math.hypot(x-props[j]*1000,y-props[j+1]*1000);
      assert(d>(seed>=2||props[j+3]>=2?3.19:5.1),'clearance between props');
    }
  }
  assert(cars>0&&poles>0&&poles<lamps.length);
  // Roads on a dry island inside a body of water remain accessible.
  data.areas.push({kind:'water',rings:[[[0,0],[1,0],[1,1],[0,1]],
    [[.001,.25],[.001,.75],[.999,.75],[.999,.25]]]});
  assert.deepEqual(scatter(),props);
  data.areas.pop();
  data.roads.push({...road,path:[[0,.5],[1e6,.5]]});
  assert.equal(scatter().length,0,'bound the search outside the visible tile');
  data.roads.pop();
  road.bridge=true;assert.equal(scatter().length,0);
  road.bridge=false;pixels.fill(0);assert.equal(scatter().length,0);
}

{
  // Exercise the common base, approach and street paint encoding. A
  // translucent field must survive as a hole in the terrain culling mask.
  const size=128,paint=new Uint8ClampedArray(size*size*4);
  const rgba=kind=>[...Buffer.from(palette[kind].slice(1),'hex'),255];
  for(let i=0;i<paint.length;i+=4)paint.set(rgba('forest'),i);
  paint.set([...rgba('farm'),...rgba('grass'),160,153,101,231,...rgba('asphalt'),
    ...rgba('pavers'),...rgba('sand'),...rgba('water'),...rgba('park')]);
  assert(!roadLights(paint,[],400,size));
  assert.deepEqual(Array.from({length:8},(_,i)=>paint[i*4+3]),[20,32,20,128,128,128,128,128]);
  const gaps=new Uint16Array(16);
  assert(finish(paint,400,size,14,4824,6159,gaps).length,'keep planting on translucent forest');
  assert(gaps.every(row=>row===65535),'do not cull terrain under open land');
}
const inland=Buffer.from(palette.water.slice(1),'hex');
const shore=new Uint8ClampedArray([0,0,0,0,82,125,130,127,...inland,255,100,102,105,255]);
assert.equal(roadLights(shore,[],100,2),false,'a coast keeps its marine cutout mask');
const fringe=new Uint8ClampedArray(16).fill(255);
fringe[15]=254;
assert.equal(roadLights(fringe,[],100,2),false,'even one partially covered edge texel matters');
assert.equal(fringe[15],127);
assert.deepEqual([...shore],[24,69,99,0,82,125,130,64,57,103,121,128,100,102,105,128]);
assert.equal(riverEdges(shore,2),9,'only the lower left pixel contains opaque river water');
// A change of tile at the same physical point adds whole cycles only.
const waveSource=fs.readFileSync(__dirname+'/../waves.js','utf8');
for(const [shader,term] of [[source,'vec2 bend='],[waveSource,'vec2 p=mat2('],[waveSource,'vec2 cap=mat2(']]){
  const line=shader.split('\n').find(s=>s.includes(term));
  const cycles=line.match(/mat2\(([^)]+)\)/)[1].split(',').map(Number);
  assert.equal(cycles.length,4);assert(cycles.every(Number.isInteger));
}
const THREE=Function(fs.readFileSync(__dirname+'/../vendor/three.js','utf8')+';return THREE')();
const triangle=new THREE.BufferGeometry(),materials=new Map(),draws=new Map();
const deckProbe=new THREE.BufferGeometry();
let roadAlpha,deckAlpha;
let accept,discard,terrain,ranges,shadowRanges,viewLens,holdingTerrain,flushes=0;
let waitForCentre=false,centreReadyAt;
let now=500,eye,upload,allocated=0,stale,patched,solar,drift,shade,casts=0,inset,insetScale,weather,compiles=0,updates=0;
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
{
  // Evaluate the fragment's material and fade expressions against actual
  // worker pixels. No wave displacements or WebGL context are needed here.
  const districtCoast=Function(source+';return districtCoast')();
  const body=source.match(/if\(available<\.006\)discard;[\s\S]*?float sea=smoothstep[^;]+;/)[0]
    .replace(/\bfloat\b/g,'const').replace(/discard;/g,'return [0,0,0];')
    .replace(/data\.rgb=vec3\(([^)]+)\)\/255\.;/,'[data.r,data.g,data.b]=[$1].map(x=>x/255);');
  const blend=source.match(/a=mix\(a,available,[^;]+;[\s\S]*?(?=rgb=data\.rgb;)/)[0];
  const smoothstep=(a,b,x)=>{const u=clamp((x-a)/(b-a),0,1);return u*u*(3-2*u)};
  const probe=Function('smoothstep','mix','coast','coverage','data','weather','a','available',
    body+blend+'return [a,wet,sea];').bind(null,smoothstep,(a,b,t)=>a*(1-t)+b*t);
  const sample=(tile,[r,g,b,a],sky=0,fade=1)=>probe(districtCoast(tile),Math.min(1,a/128),
    {r:r/255,g:g/255,b:b/255},{w:sky},fade,fade);
  const dry=new Uint8Array(169).fill(1),empty=new Uint8ClampedArray(16);
  roadLights(empty,[],100,2,{dry});
  // The worker leaves both of these pixels unplanted. Only dry filler
  // must retain the original procedural grass and woodland on fallback.
  const meadow=fs.readFileSync(__dirname+'/../meadow.js','utf8');
  const rejection=meadow.match(/float cover=paint\.a;[\s\S]*?(?=if\(lawn\)green=)/)[0]
    .replace(/\b(float|bool)\b/g,'const').replaceAll('return;','return false;');
  const admit=Function('paint','tree','mapped','cell',rejection+'return !lawn;');
  const pixel=([r,g,b,a])=>({r:r/255,g:g/255,b:b/255,a:a/255});
  for(const tree of [true,false]){
    const root={x:.4,y:.4};
    for(const fade of [0,.5,1]){
      assert.equal(admit(pixel(empty),tree,fade,root),true);
      assert.equal(admit(pixel(shore),tree,fade,root),fade===0);
    }
    assert(!admit(pixel([102,102,102,128]),tree,1,root));
  }
  const port={counts:{coast:true,water:true},dry,water:false};
  assert.equal(districtCoast(port),1,'a surveyed port overrides coarse dry land');
  for(const tile of [port,{counts:{water:true}},{dry:new Uint8Array(169)},{water:true}]){
    for(const sky of [0,.25,1])for(const fade of [.3,1])
      assert.deepEqual(sample(tile,shore,sky,fade),[fade,1,1],'the sea occludes land throughout the sky transition');
    assert.deepEqual(sample(tile,[57,103,121,128]),[1,1,0],'inland waves stay distinct');
    assert.deepEqual(sample(tile,[102,102,102,128]),[1,0,0],'do not flood a pier');
    const [opacity,wet]=sample(tile,[63,85.5,100.5,64]);
    assert.ok(opacity===1&&wet>0&&wet<1,'filter the bank without a transparent seam');
  }
  for(const pixel of [empty,shore,[120,131,96,8],[161,153,101,20],[66,102,71,32]])
    assert.deepEqual(sample({dry},pixel),[1,0,0],'an empty inland tile never starts marine shading');
  assert.deepEqual(sample({},shore),[0,0,0],'unknown coverage preserves the atlas');
  assert.deepEqual(sample({},shore,1),[1,0,0],'a standalone camera still has ground');
}
const chunks=new Set(),neighbors=new Map(),diagonals=new Map(),banks=new Map();
let activeProgram,kind,cloudFlow,cloudUnit;
let chunk,waterTap,chunkAlpha,casterAlpha,focus,windowTop,shelter,foundation,aerial;
function resource(){allocated++;return {}}
function remove(){allocated--}
const foliageCache=new WeakMap();
const profileDraws=new WeakMap();
let canopyLOD;
let plantTile;
const gl=new Proxy({
  createTexture:resource,createFramebuffer:resource,
  deleteTexture:remove,deleteFramebuffer:remove,
  isContextLost:()=>false,getUniformLocation:(_,key)=>key,
  useProgram(p){activeProgram=p},
  uniform1i(key,v){
    if(key==='vaporNoise')cloudUnit=v;
    if(key==='kind'){
      assert.equal(activeProgram,'districts');
      kind=v;
    }
  },
  uniform1f(key,v){
    if(key==='shelter')shelter=v;
    if(key==='aerial')aerial=v;
    if(key==='insetScale')insetScale=v;
    if(key==='canopyLOD')canopyLOD=v;
  },
  uniform2f:(key,...v)=>{if(key==='tile'&&activeProgram==='district-forest')plantTile=v},
  uniform3f:(key,...v)=>{if(key==='focus')focus=v},
  uniform4f:(key,...v)=>{
    if(key==='cloudFlow')cloudFlow=v;
    if(key==='chunk'){chunk=v[0]+'/'+v[1];chunks.add(chunk);chunkAlpha=v[3]}
    if(key==='tile')casterAlpha=v[3];
    if(key==='neighbors')neighbors.set(chunk,v);
    if(key==='banks')banks.set(chunk,v);
    if(key==='diagonals')diagonals.set(chunk,v);
    if(key==='eye')eye=v;
    if(key==='solar')solar=v;
    if(key==='drift'){drift=v;casts++}
    if(key==='shadowMap')shade=v;
    if(key==='inset')inset=v;
    if(key==='weather')weather=v;
    if(key==='waterTap')waterTap=v;
  },
  texSubImage3D:(...args)=>{
    if(args[5]===193)upload=args.at(-1);
    if(args[5]===320)foundation=args.at(-1);
  }
},{get:(obj,key)=>obj[key]??(()=>{})});
const pixels=new Uint8Array(192*192*4);
const sample=(x,y)=>((clamp(x,0,191)**2+clamp(y,0,191)*11)%513)-120.25;
for(let y=0;y<192;y++)for(let x=0;x<192;x++){
  const h=32768+sample(x,y),i=4*(192*y+x);
  pixels[i]=h>>8;pixels[i+1]=h&255;pixels[i+2]=h%1*256;pixels[i+3]=255;
}
const vertex=(x,y)=>(sample(x,y)+sample(x-1,y)+sample(x,y-1)+sample(x-1,y-1))/4;
function reference(u,v){
  u=clamp(u*64,0,192);v=clamp(v*64,0,192);
  const x=Math.floor(u),y=Math.floor(v),dx=u-x,dy=v-y;
  const a=vertex(x,y),b=vertex(x+1,y),c=vertex(x,y+1),d=vertex(x+1,y+1);
  return dx>=dy?a+(b-a)*dx+(d-b)*dy:a+(c-a)*dy+(d-c)*dx;
}
const options={districts:true,terrain:100,brightness:100,buildings:true,shading:true,
  lights:100,waves:80,glint:100,foam:60,waveTime:15,clouds:45};
const pose={a:0,s:1,c:0,flight:{lat:0,lon:0,tx:0,ty:0,D:140/2e7,scale:1,alt:1.75/2e7,x0:400,y0:300,
  x:1.5,y:1.5,left:0,top:0,ox:1.5,oy:1.5,m:[1000,0,0,1000],span:1000}};
const seeds=new Set(),catalogue={pending:false};
let foliageReveal=0,foliageBinds=0;
const creation=vm.runInNewContext(source+'\ncreateDistricts',{
  THREE,mapEngines:new Map([[gl,{triangle,materials}]]),
  releaseMapArray:Function(fs.readFileSync(__dirname+'/../shader.js','utf8')+';return releaseMapArray')(),
  treeZones:Function(fs.readFileSync(__dirname+'/../forest.js','utf8')+';return treeZones')(),
  foliageGLSL:'',districtEdgeGLSL:'',districtHeightGLSL:'',treeShapeGLSL:'',treeSurfaceGLSL:'',foliageCache,
  bindFoliage(context,location,unit){
    assert.equal(context,gl);
    assert.equal(activeProgram,'districts');
    assert.equal(location,'foliage');
    assert.equal(unit,12);
    foliageBinds++;
    return foliageReveal;
  },
  releaseMapProgram(_,p){materials.get(p).dispose();materials.delete(p)},
  createShaderBatch(){
    compiles++;
    return {begin(name,options){
      materials.set(name,new THREE.RawShaderMaterial({name,depthTest:false,depthWrite:false,...options}));
      return {program:name,shader(){}};
    },ready:async()=>{}};
  },
  renderMapBatch(_,g,material,starts,counts,n){
    if(material.name==='district-shadow'){
      assert.equal(activeProgram,material.name);
      shadowRanges=Array.from({length:n},(_,i)=>[starts[i],counts[i]]);
      return;
    }
    assert.equal(material.name,'districts');assert.equal(activeProgram,material.name);
    assert.equal(kind,1);
    ranges=Array.from({length:n},(_,i)=>[starts[i],counts[i]]);
  },
  renderMapMesh(_,g,material){
    assert(g.isBufferGeometry);
    if(material.name==='district-grid'||material.name==='districts'){
      assert.equal(activeProgram,material.name);
      if(material.name==='district-grid'){
        assert.equal(g.attributes.pos.itemSize,2);
        if(chunk==='1/1')roadAlpha=chunkAlpha;
      }else if(g===deckProbe){assert.equal(kind,3);deckAlpha=chunkAlpha}
      else if(g.isInstancedBufferGeometry){
        assert.equal(kind,2);
        profileDraws.set(g,[canopyLOD,g.drawRange.start,Math.min(g.drawRange.count,g.index.count)]);
      }else assert.equal(kind,1);
    }
    if(!draws.has(material.name))draws.set(material.name,new Set());
    draws.get(material.name).add(g);
  },
  ...Function(['waves','marine'].map(n=>fs.readFileSync(__dirname+'/../'+n+'.js','utf8')).join('\n')+
    ';return {setWater,setWaterOrigin,setWaterTap,waterGLSL,wakeGLSL}')(),
  ...Function(fs.readFileSync(__dirname+'/../scene.js','utf8')+';return {moonFlux,twilightWidth}')(),
  navigator:{deviceMemory:4},performance:{now:()=>now},innerWidth:800,innerHeight:600,
  location:{protocol:'https:'},CityCatalog:catalogue,cityReliefSource:()=>'current',
  Carto:{xy:(lat,lon)=>[lon,lat]},CityCoast:{ready:Promise.resolve()},
  createSkyline:()=>({sample:()=>null,dispose(){}}),
  CityGeo:{frame:f=>f.D===0?pose.flight:f,seeds,available:(i,j)=>seeds.has('14/'+i+'/'+j),geo:(u,v)=>[u,v]},time:0,meteo:{cloudAt:()=>({cloud:20,wind:10,direction:270})},
  dirty:false,requestAnimationFrame:()=>{},ease01:t=>{t=clamp(t,0,1);return t*t*(3-2*t)},RAD:Math.PI/180,clamp,
  cityStream:(_accept,_discard,heights,detail,hold)=>({
    tiles:new Map(),reset(){this.tiles.forEach(_discard);this.tiles.clear();upload=null;centreReadyAt=undefined},
    demReady:()=>!!upload,demFailed:()=>false,issue:()=>'',
    flush(){
      flushes++;
      if(centreReadyAt!==undefined){heights(pixels,centreReadyAt);centreReadyAt=undefined}
    },
    update(f){
      windowTop=f.top;viewLens=f.lens;accept=_accept;discard=_discard;terrain=heights;holdingTerrain=hold;updates++;
      if(!upload&&!waitForCentre)heights(pixels);
    },
    refine(x,y,width){
      stale=opaque=>detail({x,y,span:1000,width},{pixels,opaque});
      return true;
    }
  })
})(gl,{});
const draw=(lon=0)=>creation.draw(pose,options,{sun:{lat:0,lon}},2600);
async function test(){
  const covers=()=>creation.covers(pose,options,2600);
  // Outside all offline windows, don't pay for an empty city.
  draw();
  const outside=creation.stats();
  assert(outside.offline);assert.equal(outside.issue,'');
  assert.equal(outside.errors,0);assert.equal(outside.ready,0);assert.equal(outside.demError,false);
  assert.equal(allocated+updates+compiles,0);assert(!covers());
  creation.stop();assert.equal(creation.current(),null);
  // Only an approaching local destination may start the worker this early.
  pose.flight.D=180000/2e7;options.moving=true;
  options.approach={...pose.flight,D:1100/2e7};
  draw();assert.equal(allocated+updates+compiles,0);
  catalogue.pending=true;
  draw();assert.equal(allocated+updates+compiles,0,'infill must wait for the catalogue');
  seeds.add('14/1/1');
  const approachDraw=()=>creation.draw(pose,options,{sun:{lat:0,lon:0}},.1);
  options.districts=false;approachDraw();
  assert.equal(allocated+updates+compiles,0,'districts disabled');
  options.districts=true;
  approachDraw();approachDraw();
  assert(holdingTerrain());assert.equal(flushes,1,'consume hidden heights even while the catalogue blocks update');
  assert.equal(updates,1,'start one bundled window before the place index is ready');
  assert(allocated>0);assert.equal(compiles,0);assert.equal(creation.current(),null);
  const windowSize=allocated;
  const destination=options.approach;
  options.approach={...destination,ty:.000001};
  approachDraw();
  assert.equal(flushes,2,'a moving destination must not keep delaying the grid');
  assert.equal(updates,1,'retain the window for a new target in the same tile');
  seeds.add('14/1/2');
  options.approach={...destination,ty:.00008,top:1,y:2.5,oy:1.5};
  approachDraw();approachDraw();
  assert.equal(windowTop,1,'redirect a hidden prefetch while the catalogue is loading');
  assert.equal(updates,2);assert.equal(allocated,windowSize);
  assert.equal(compiles,0);assert.equal(creation.current(),null);
  const second=options.approach;
  options.approach=null;
  creation.draw({...pose,flight:{...pose.flight,D:9000/2e7}},options,{sun:{lat:0,lon:0}},2600);
  assert.equal(allocated,0,'stop a hidden prefetch if the flight ends in a different window');
  options.approach=second;
  approachDraw();assert.equal(updates,3,'a new destination can still start before the catalogue');
  options.approach={...destination,ty:.001,top:12};
  approachDraw();
  assert.equal(allocated,0,'cancel a stale prefetch when the new target needs the catalogue');
  seeds.delete('14/1/2');
  options.approach=destination;
  approachDraw();assert.equal(updates,4);
  catalogue.pending=false;approachDraw();
  assert.equal(compiles,1);assert.equal(updates,5);assert.equal(allocated,windowSize);
  assert.equal(creation.current(),null,'a prefetched city is still invisible');
  await new Promise(resolve=>setImmediate(resolve));
  // Two temporary rows must not evict the destination during descent.
  const approach=(top,y,distance)=>creation.draw({...pose,flight:{...pose.flight,
    top,y,oy:y-top,D:distance/2e7}},options,{sun:{lat:0,lon:0}},2600);
  for(const [top,y,d] of [[-2,-.12,21100],[-1,.7,15500],[0,1.14,9600]]){
    approach(top,y,d);
    assert.equal(creation.current().top,0);
    assert(!holdingTerrain(),'never defer a visible grid while retaining the destination origin');
    assert(Math.abs(eye[1]-y)<1e-8,'the prefetched origin must preserve the eye');
    assert.equal(focus[1],y);
  }
  // The target traverses a tile boundary at sea, with mapped land
  // still in frame. Only the integer window origin may jump.
  for(const d of [5000,9700]){
    approach(0,1.9999,d);
    const opacity=creation.current().amount;
    approach(1,2.0001,d);
    const next=creation.current();
    assert(next&&!next.offline&&next.top===1);
    assert.equal(next.amount,opacity);
    assert(Math.abs(next.top+focus[1]-2.0001)<1e-8);
  }
  // Wide-screen travel can stay wholly within the regional range.
  // Start loading the final row even next to an empty foreground tile.
  creation.stop();
  Object.assign(options.approach,{tx:0,ty:0});
  const wideHop={...pose,flight:{...pose.flight,D:18000/2e7,tx:0,ty:-.003,top:-36}};
  waitForCentre=true;
  creation.draw(wideHop,options,{sun:{lat:0,lon:0}},1200);
  waitForCentre=false;
  assert.equal(windowTop,0);
  assert.equal(creation.current(),null);
  assert(!upload&&holdingTerrain());
  centreReadyAt=now;
  // Loading time behind a distant camera must not consume the fade.
  // A single large frame step can carry the eye directly into the city.
  creation.tiles.set('14/1/1',{x:1,y:1,slot:0,born:now,counts:{roads:1}});
  now+=1000;
  for(const alpha of [0,.5,1]){
    chunkAlpha=undefined;
    approach(0,1.5,1500);
    assert.equal(creation.current().level,1,'deferred relief ages from the centre arrival');
    assert.equal(chunkAlpha,alpha,'reveal begins with the first visible frame');
    now+=165;
  }
  chunkAlpha=undefined;
  approach(1,2.01,1500);
  assert.equal(chunkAlpha,1,'scrolling must keep a shared tile opaque');
  creation.stop();
  creation.draw(wideHop,options,{sun:{lat:0,lon:0}},1200);
  // A new destination must cancel the old origin lock.
  options.approach.ty=-.003;
  creation.draw(wideHop,options,{sun:{lat:0,lon:0}},1200);
  assert.equal(creation.stats().ready,0);assert.equal(upload,null);
  delete options.approach;creation.stop();
  seeds.clear();seeds.add('14/1/2');pose.flight.D=140/2e7;options.moving=false;

  waitForCentre=true;
  draw();await new Promise(resolve=>setImmediate(resolve));now+=120;draw();
  assert.equal(creation.current(),null,'a window without elevations cannot draw the previous or a flat grid');
  waitForCentre=false;draw();
  options.waterTap={layer:'city',x:1.75,y:1.25,at:14.75,radius:8};
  draw();assert.deepEqual(waterTap,[1750,1250,.25,8]);
  pose.flight.left++;draw();assert.deepEqual(waterTap,[750,1250,.25,8]);
  pose.flight.left--;delete options.waterTap;draw();assert.deepEqual(waterTap,[0,0,0,0]);
  assert.equal(eye[3],1,'the first painted frame already uses the full DEM');
  assert(Math.abs(eye[2]-reference(1.5,1.5)-1.75)<1e-6,'eye and ground start at the same elevation');
  stale();assert(creation.stats().street);
  now+=500;
  pose.flight.ox+=.05;draw();stale();draw();
  assert.equal(inset[3],1,'50 m recenter must retain street sharpness');
  pose.flight.ox+=.15;draw();stale();draw();
  assert.equal(inset[3],0,'a non-overlapping patch must fade in');
  // The tighter pavement patch reuses the allocation, rejects a stale
  // response and stays sharp during short walks across the zoom boundary.
  const districtPatch=stale;
  pose.flight.D=44/2e7;draw();stale();districtPatch();draw();
  assert.equal(inset[2],1000/88);
  const walkPatch=stale;
  pose.flight.D=64/2e7;draw();assert.equal(stale,walkPatch);
  now+=500;pose.flight.ox+=.023;draw();assert.notEqual(stale,walkPatch);
  stale();draw();assert.equal(inset[3],1);
  const texel=(inset[0]-Math.floor(inset[0]))*inset[2]*1024;
  assert(Math.abs(texel-Math.round(texel))<1e-6);
  // Street shots keep a short orbit even when the eye rises above a
  // crossroad. Hold the same sharp extent as the raster size switches.
  const lensHeight=height=>{
    pose.flight.street={height,weight:1,tilt:.1,focal:600};
    now+=40;draw();
  };
  pose.flight.D=25/2e7;
  const overheadPatch=stale;
  lensHeight(3);assert.notEqual(stale,overheadPatch);
  const small=stale;
  stale();draw();
  assert(Math.abs(inset[1]-pose.flight.oy+.02156)<.00008,'street patch must face north');
  for(const height of [4.99,5.01,6.2]){lensHeight(height);assert.equal(stale,small)}
  lensHeight(6.26);assert.notEqual(stale,small);
  stale();draw();assert.equal(inset[2],1000/194);assert.equal(inset[3],1);
  assert(Math.abs(inset[2]*insetScale-1000/88)<1e-6);
  const broad=stale;
  for(const height of [7,8,9,13])lensHeight(height);
  assert.equal(insetScale,1);
  for(const height of [5.01,4.99,4.2]){lensHeight(height);assert.equal(stale,broad)}
  assert(Math.abs(inset[2]*insetScale-1000/88)<1e-6);
  lensHeight(3);assert.notEqual(stale,broad);
  stale();draw();assert.equal(inset[2],1000/88);assert.equal(inset[3],1);
  // A 32 m camera looking along the streets needs sharp paint ahead.
  // Test a half-turn, a rotated local projection and a return to nadir.
  lensHeight(32);stale();draw();now+=500;draw();
  const forward=(x,y)=>{
    assert(Math.abs((inset[0]-pose.flight.ox)*1000-x)<.2);
    assert(Math.abs((inset[1]-pose.flight.oy)*1000-y)<.2);
  };
  forward(0,-84.39);
  const held=stale;
  pose.a=.03;draw();assert.equal(stale,held,'a small turn should not trigger a raster job');
  pose.a=Math.PI;draw();stale();draw();forward(0,84.39);
  pose.flight.m=[0,-1000,1000,0];draw();stale();draw();forward(-84.39,0);
  pose.flight.street.tilt=Math.PI/2;draw();stale();draw();forward(0,0);
  pose.a=0;pose.flight.m=[1000,0,0,1000];
  delete pose.flight.street;
  const saved={...pose.flight};
  pose.s=Math.sin(4*Math.PI/180);pose.c=Math.cos(4*Math.PI/180);
  Object.assign(pose.flight,{D:32/pose.s/2e7,alt:32/2e7,scale:42000});
  draw();stale();now+=500;draw();forward(0,-84.39);
  assert.equal(inset[3],1,'a long horizontal orbit must retain sharp street paint');
  const acrossRow=stale;
  pose.flight.top++;pose.flight.oy--;draw();
  assert.equal(stale,acrossRow,'rebase the inset when the eye remains on a retained tile');
  assert.equal(inset[3],1);forward(0,-84.39);
  pose.s=1;pose.c=0;Object.assign(pose.flight,saved);
  // Two metres across a tile border is inside the normal dead band,
  // but the new street patch must come from the other source now.
  pose.flight.D=44/2e7;pose.flight.span=1000.05;pose.flight.ox=1.9999999;draw();stale();now+=500;draw();
  assert.equal(Math.floor(Math.fround(inset[0])),1,'float32 must preserve the owning tile');
  pose.flight.span=1000;
  const across=stale;
  pose.flight.ox=2.001;draw();assert.notEqual(stale,across);
  stale();draw();assert.equal(inset[3],0,'fade in the new source across the seam');
  pose.flight.D=140/2e7;draw();stale();draw();assert.equal(inset[2],1000/194);
  const points=[-.01,0,.001,.6125,.999,1,1.001,1.5,1.67,2.1,2.999,3,3.015];
  for(const x of points)for(const y of points){
    Object.assign(pose.flight,{ox:x,oy:y});draw();
    assert.equal(eye[3],1);
    assert(Math.abs(eye[2]-reference(x,y)-1.75)<1e-6);
    assert(Math.abs(creation.rise(x,y)-reference(x,y))<1e-6);
  }
  const centre={slot:0,x:1,y:1,born:1,counts:{tallest:20,roads:1,buildings:1}};
  const mesh=new Float32Array(6*8);
  const contact=new Uint8Array(320*320);
  accept(centre,{pixels,mesh,trees:new Float32Array(),contact});
  assert.equal(foundation,contact);
  creation.tiles.set('centre',centre);
  creation.tiles.set('damaged',{error:true});
  assert.equal(creation.stats().errors,1);assert.equal(creation.stats().ready,1);
  creation.tiles.delete('damaged');
  const {pos,extra}=centre.blocks.attributes;
  assert.equal(pos.data.array,mesh);assert.equal(extra.data,pos.data);
  assert.deepEqual([pos.data.stride,pos.offset,extra.offset,centre.blocks.drawRange.count],[8,0,4,6]);
  draw(45);assert(solar[0]>0&&drift[0]<0&&shade[3]>0);assert.equal(casts,1);
  assert.equal(shelter,1);
  assert(draws.get('district-shadow').has(centre.blocks));
  pos.data.onUploadCallback();assert.equal(pos.data.array,null);assert.equal(extra.count,6);
  assert.equal(materials.get('district-shadow').blendEquation,THREE.MaxEquation);
  assert(draws.get('districts').has(centre.blocks));
  assert(!draws.get('district-grid').has(centre.blocks));
  for(const name of ['district-sky','districts','district-grid']){
    const m=materials.get(name);
    assert.equal(m.blending,THREE.CustomBlending);assert.equal(m.blendSrcAlpha,THREE.OneFactor);
    assert.equal(m.depthTest,name!=='district-sky');assert.equal(m.depthWrite,name!=='district-sky');
    if(m.depthTest)assert.equal(m.depthFunc,THREE.LessDepth);
  }
  draw(45);assert.equal(casts,1); // unchanged sun reuses the mask
  draw(-45);assert(solar[0]<0&&drift[0]>0);assert.equal(casts,2);
  options.buildings=false;draw(-45);assert.equal(shade[3],0);
  assert.equal(shelter,0);
  options.buildings=true;draw(180);assert.equal(shade[3],0);assert.equal(solar[3],1);
  assert.equal(shelter,1);
  const night=(lon,phase=.5)=>creation.draw(pose,{...options,moon:true,autoPhase:true},
    {sun:{lat:0,lon:180},moon:{lat:0,lon},phase},2600);
  night(45);
  const full=shade[3],lit=casts;
  assert(full>0&&full<.33&&drift[0]<0&&solar[2]<0);
  night(45,.25);assert(Math.abs(shade[3]-full/2)<1e-6);
  night(45,0);assert.equal(shade[3],0);
  night(175);assert.equal(shade[3],0);assert.equal(casts,lit);
  night(-45);assert(drift[0]>0);assert.equal(casts,lit+1);
  options.lights=0;draw(180);assert.equal(solar[3],0);
  options.brightness=150;options.lights=100;draw(0);assert.equal(solar[3],0);
  patched=stale;
  seeds.add('14/1/1');
  pose.flight.D=900/2e7;draw();
  patched();assert(!creation.stats().street);
  // There is no painted road under an elevated span, even at altitude.
  centre.bridges=deckProbe;
  for(const distance of [6400,4000,900]){
    pose.flight.D=distance/2e7;
    deckAlpha=roadAlpha=undefined;
    draw(180);
    assert(roadAlpha>0);
    assert.equal(deckAlpha,roadAlpha,'bridge and approaches must fade together at '+distance);
  }
  delete centre.bridges;
  // Both positions have the same snapped shadow bounds. Only the tree
  // draw distance changes, so the cached caster mask must be invalidated.
  options.woods=true;
  const edge={slot:2,x:0,y:1,span:1000,born:1,counts:{}};
  accept(edge,{pixels,mesh:new Float32Array(),trees:new Float32Array([.6,.5,8,.35,.99,.5,18,.75])});
  creation.tiles.set('edge',edge);
  assert(edge.trees.isInstancedBufferGeometry&&edge.trees.attributes.pos.isInstancedBufferAttribute);
  assert.equal(edge.trees.attributes.corner,edge.trees.attributes.extra);
  const profiles=edge.trees.index.array;
  assert.deepEqual([...profiles.slice(0,12)],[0,1,2,2,1,3,4,5,6,6,5,7]);
  assert.deepEqual([...edge.trees.attributes.corner.array.slice(24)],[.5,.5]);
  assert.deepEqual([...profiles.slice(12)],[8,9,12,9,11,12,11,10,12,10,8,12]);
  assert.equal(creation.stats().trees,2);
  Object.assign(pose.flight,{x:1.69,y:1.5,ox:1.69,oy:1.5,span:2000});
  assert.equal(foliageBinds,0);
  draw();assert.equal(foliageBinds,1);
  assert(!draws.get('districts')?.has(edge.trees));
  assert(!draws.get('district-shadow')?.has(edge.trees));
  foliageReveal=1;
  draw();assert.equal(drift[3],1);
  assert.equal(foliageBinds,2);
  assert(draws.get('district-shadow').has(edge.trees));
  assert(draws.get('districts').has(edge.trees));
  edge.trees.attributes.pos.onUploadCallback();assert.equal(edge.trees.attributes.pos.array,null);
  const withTrees=casts;
  draw();assert.equal(casts,withTrees);
  pose.flight.x=pose.flight.ox=1.71;
  draw();assert.equal(drift[3],0);assert.equal(casts,withTrees+1);
  pose.flight.x=pose.flight.ox=1.69;
  draw();assert.equal(drift[3],1);assert.equal(casts,withTrees+3);
  // Both the billboard and its shadow reach zero before the slot drops.
  for(const [distance,low,high] of [[1050,.999,1.001],[1225,.49,.51],[1399.98,0,.001]]){
    pose.flight.x=pose.flight.ox=1+distance/2000;
    draw();assert.equal(chunk,'0/1');
    assert(chunkAlpha>low&&chunkAlpha<high);
    assert(Math.abs(casterAlpha-.74*chunkAlpha)<.001);
    foliageReveal=.5;
    const full=chunkAlpha;
    draw();assert(Math.abs(chunkAlpha-full*.5)<.001);
    assert(Math.abs(casterAlpha-.74*chunkAlpha)<.001);
    foliageReveal=1;
  }
  pose.flight.x=pose.flight.ox=1+1400.02/2000;
  draws.clear();draw();assert(!draws.get('districts')?.has(edge.trees));
  // The near and far batches must use the same local tile origin. A
  // crown height passed as a row moves every solid tree outside the map.
  const approachForest={...pose.flight};
  const previousTerrain=options.terrain;
  options.terrain=1;
  creation.tiles.delete('centre');
  creation.tiles.set('14/1/1',centre);
  Object.assign(pose.flight,{x:1.02,ox:1.02,m:[0,1000,-1000,0],D:30/2e7,
    street:{weight:1,tilt:0,focal:600,height:1.8}});
  const closeTrees=[];
  foliageCache.set(gl,{models:{
    bind(){},finish(){},
    plant(_,x,y,h,seed,d2,focal,height,opacity){closeTrees.push({x,y,height,opacity})}
  }});
  draw();
  assert.deepEqual(plantTile,[0,1]);
  assert.equal(closeTrees.length,1);
  assert(closeTrees[0].opacity>0&&Number.isFinite(closeTrees[0].height));
  assert.equal(edge.trees.profiles.instanceCount,1);
  assert.equal(edge.trees.instanceCount,2,'keep the complete shadow buffer');
  const farRoots=edge.trees.profiles.attributes.pos;
  assert.equal(farRoots.array[0],Math.fround(.6));
  const farVersion=farRoots.version;
  draw();
  assert.equal(farRoots.version,farVersion,'an unchanged distant neighbour needs no upload');
  assert.equal(closeTrees.length,2,'the near mesh must still be submitted');
  // At 100 m the .75 seed has a 220.8 m mesh radius. With shear the
  // .99 root's offset of (-.21,.04) tiles maps to (-56,-186,-100) m
  // in the distance test. Moving 10 m makes it (-56,-196,-100) m.
  // Both roots stay in view. Check against the original planting positions.
  Object.assign(pose.flight,{y:1.46,oy:1.46,m:[0,1000,-1400,600],
    street:{weight:1,tilt:.3,focal:600,height:100}});
  const outer=[Math.fround(.6),.5],inner=[Math.fround(.99),.5];
  for(const [x,near,far] of [[1.20,[inner],[outer]],[1.21,[],[outer,inner]],[1.20,[inner],[outer]]]){
    pose.flight.x=pose.flight.ox=x;
    closeTrees.length=0;
    draws.clear();draw();
    const batch=edge.trees.profiles;
    assert(draws.get('districts').has(batch));
    assert.deepEqual(closeTrees.map(p=>[p.x,p.y]),near,'solid roots at '+x);
    assert.deepEqual(Array.from({length:batch.instanceCount},(_,i)=>
      [farRoots.array[i*4],farRoots.array[i*4+1]]),far,'distant roots at '+x);
  }
  foliageCache.delete(gl);
  creation.tiles.delete('14/1/1');
  creation.tiles.set('centre',centre);
  options.terrain=previousTerrain;
  delete pose.flight.street;
  Object.assign(pose.flight,approachForest);
  // The standalone sky must cover every pixel before the world is skipped.
  let released=0;
  for(const g of [centre.blocks,edge.trees])g.addEventListener('dispose',()=>released++);
  creation.tiles.forEach(discard);creation.tiles.clear();assert.equal(released,2);
  Object.assign(pose.flight,{D:25/2e7,street:{weight:1,tilt:.1,focal:600,height:1.75}});
  draw();assert(!covers());assert.equal(weather[3],0);
  // An incomplete coastal sky still uses the world pass. Taking the
  // first step into the street lens must not reveal every distant roof.
  assert.equal(focus[2],0);
  const lens=pose.flight.street;
  delete pose.flight.street;draw();
  const orbit=focus[2];
  assert(orbit>0);
  // An ordinary shallow orbit also sees through several rows. Loading a
  // new row must not shorten visibility for terrain that is already here.
  const angle={s:pose.s,c:pose.c};
  Object.assign(pose,{s:Math.sin(.07),c:Math.cos(.07)});
  draw();assert.equal(weather[3],0);assert.equal(focus[2],0);
  Object.assign(pose,angle);
  pose.flight.street={...lens,weight:.0001,tilt:Math.atan2(pose.s,pose.c)};
  draw();assert(Math.abs(focus[2]/orbit-.9999)<1e-6);
  pose.flight.street=lens;
  for(let x=0;x<3;x++)for(let y=0;y<3;y++){
    const key='14/'+x+'/'+y;
    creation.tiles.set(key,{x,y,born:now,counts:{roads:1,buildings:1},occupied:new Uint16Array(16).fill(65535)});
  }
  now+=165;draw();assert(!covers());assert.equal(weather[3],.5);assert.equal(weather[0],.325);
  now+=165;draw();assert(covers());assert.equal(weather[3],1);assert.equal(weather[0],.2);
  assert.equal(cloudUnit,12);
  assert(cloudFlow.every(Number.isFinite));
  assert(cloudFlow[2]>0&&Math.abs(cloudFlow[3])<1e-6,'west wind should carry clouds east');
  assert(draws.get('district-sky').has(triangle));
  // A missing tile behind a horizontal camera cannot contribute even
  // through the .32 tile feather. Turning around must reveal the world.
  const rear=creation.tiles.get('14/1/2');
  rear.born=0;draw();
  assert(viewLens.outside(rear)>.48&&covers());
  pose.a=Math.PI;draw();
  assert(viewLens.outside(rear)<0&&!covers());
  pose.a=0;rear.born=1;
  const grid=[...draws.get('district-grid')].find(g=>g.attributes.pos.itemSize===2);
  assert.equal(grid.index.count,64*64*6);
  grid.addEventListener('dispose',()=>released++);
  // A 125° lens 500 m above the city sees past the adjacent 800 m edges,
  // even though the orbit distance remains just 25 m.
  Object.assign(pose.flight,{x:1.5,y:1.5,ox:1.5,oy:1.5,span:1600,m:[1600,0,0,1600]});
  const rad=Math.PI/180;
  Object.assign(pose.flight.street,{height:500,tilt:75*rad,focal:400/Math.tan(62.5*rad)});
  chunks.clear();draw();assert(chunks.has('0/1')&&chunks.has('2/1'),'wide camera must draw both adjacent tiles');
  assert.deepEqual(neighbors.get('1/1'),[1,1,1,1]);
  // Only continue measured riverbanks into unpainted generated tiles
  // supported by a local DEM. Ignore neighbors still being decoded.
  const river=creation.tiles.get('14/1/1');
  for(const t of creation.tiles.values())t.slot=t.x+3*t.y;
  // The rural pass sees the same four neighbors and diagonals. The
  // zero padding represents the absent row beyond each outside edge.
  let pages;
  function canopyPages(centerFade=1){
    let calls=0;
    creation.draw(pose,options,{sun:{lat:0,lon:0}},2600,(anchor,data)=>{
      assert(anchor&&data);
      if(pages)assert.equal(data,pages);
      pages=data;calls++;
    });
    assert.equal(calls,1);
    const expected=new Array(50).fill(0);
    for(const t of creation.tiles.values())if(t.born){
      const i=2*(6+t.x+5*t.y);
      expected[i]=t.slot;expected[i+1]=t===river?centerFade:1;
    }
    assert.deepEqual([...pages],expected);
  }
  canopyPages();
  // The lens can look across a missing column while the roots are still
  // under the eye, well inside the previously loaded district.
  const eastColumn=[...creation.tiles.values()].filter(t=>t.x===2);
  const births=eastColumn.map(t=>t.born);
  for(const t of eastColumn)t.born=0;
  pose.flight.x=2.3;
  canopyPages();
  pose.flight.x=1.5;
  eastColumn.forEach((t,i)=>t.born=births[i]);
  const riverBorn=river.born;
  river.born=now-165;
  canopyPages(.5);
  river.born=riverBorn;
  Object.assign(river,{districts:[],water:true});
  draw();assert.equal(banks.get('1/1')[0],-1,'open sea should keep the global waves');
  for(const [key,edge] of [['0/1',4],['1/0',8],['2/1',1],['1/2',2]])
    creation.tiles.get('14/'+key).counts.riverEdges=edge;
  draw();assert.deepEqual(banks.get('1/1'),[4,2,6,8]);
  const northBank=creation.tiles.get('14/1/0');
  northBank.born=0;canopyPages();assert.deepEqual(banks.get('1/1'),[4,0,6,8]);
  northBank.born=1;river.relief=true;draw();assert.equal(banks.get('1/1')[0],-1);
  delete river.relief;delete river.districts;delete river.water;
  creation.tiles.get('14/0/0').born=0;canopyPages();
  assert.deepEqual(diagonals.get('1/1'),[0,1,1,1],'feather the missing northwest corner');
  assert.deepEqual(neighbors.get('1/1'),[1,1,1,1]);
  creation.tiles.get('14/0/0').born=1;
  // The wide lens sees a tile 0.9 spans away. Losing that tile cannot
  // leave the district sky opaque over the exposed ground.
  Object.assign(pose.flight,{ox:1.9,x:1.9,span:1000,m:[1000,0,0,1000]});
  chunks.clear();draw();assert(chunks.has('0/1')&&covers());
  creation.tiles.get('14/0/1').born=0;
  draw();assert(!covers());assert.equal(weather[3],0);
  creation.tiles.get('14/0/1').born=1;
  Object.assign(pose.flight,{ox:1.5,x:1.5,span:1600,m:[1600,0,0,1600]});
  // The nine ground-only tiles previously sent 40 grids for this turn.
  Object.assign(pose.flight.street,{height:150,tilt:75*rad,focal:900});
  let triangles=0;
  for(let i=0;i<8;i++){
    pose.a=i*45*rad;
    chunks.clear();draw();assert(chunks.has('1/1'));
    triangles+=chunks.size*grid.index.count/3;
  }
  assert(triangles<=24*grid.index.count/3,'skip tiles above and below the lens');
  pose.a=0;
  // The summit at (95,63) is visible above the horizon. Looking farther
  // up hides the entire northern tile unless a tower crosses the bottom.
  Object.assign(pose.flight.street,{height:75,tilt:-25*rad});
  chunks.clear();draw();assert(chunks.has('1/0'));
  pose.flight.street.tilt=-45*rad;
  chunks.clear();draw();assert(!chunks.has('1/0'));
  const north=creation.tiles.get('14/1/0');
  north.counts.tallest=900;
  chunks.clear();draw();assert(chunks.has('1/0'));
  delete north.counts.tallest;
  // Looking straight down, a tree rooted 8 m outside the centre can
  // overlap the image. Moving away still leaves an off-screen caster.
  options.terrain=0;
  Object.assign(pose.flight.street,{height:15,tilt:90*rad});
  pose.flight.ox=pose.flight.x=1.005;
  chunks.clear();draw();assert(!chunks.has('0/1'));
  const west=creation.tiles.get('14/0/1');
  // Keep the unique slot assigned above. Slot 1 belongs to the northern tile.
  west.span=1600;west.counts.tallest=50;
  accept(west,{pixels,mesh:new Float32Array(24),trees:new Float32Array([.6,.5,8,.35,.9999,.5,23,.5])});
  draw();assert(draws.get('districts').has(west.trees));
  // The cap alone suffices when looking down from high above the DEM.
  // Both upright transects remain until the end of the fade, then come
  // back on descent. Read the range at submission, before it is restored.
  for(const [height,lod] of [[100,0],[700,.5],[900,1],[1400,1],[700,.5],[15,0]]){
    pose.flight.street.height=height;
    profileDraws.delete(west.trees);
    draw();
    assert.deepEqual(profileDraws.get(west.trees),lod===1?[1,12,12]:[lod,0,24]);
    assert.equal(west.trees.drawRange.start,0);
    assert.equal(west.trees.instanceCount,2);
  }
  // Keep the western tile and its casters, but skip its two trees once
  // both crowns leave the narrow lens. Return after the roots are uploaded.
  west.trees.attributes.pos.onUploadCallback();
  pose.flight.oy=pose.flight.y=1.6;
  draws.clear();chunks.clear();draw(45);
  assert(chunks.has('0/1')&&draws.get('district-shadow').has(west.trees));
  assert(!draws.get('districts')?.has(west.trees));
  pose.flight.oy=pose.flight.y=1.5;
  draws.clear();draw();assert(draws.get('districts').has(west.trees));
  pose.flight.ox=pose.flight.x=1.1;
  draws.clear();chunks.clear();draw(45);
  assert(!chunks.has('0/1')&&draws.get('district-shadow').has(west.blocks));
  discard(west);delete west.blocks;delete west.trees;delete west.counts.tallest;
  // At 15 m a narrow lens clips most of a dense plantation. The first
  // instance must move in both directions after releasing the CPU roots.
  const grove=new Float32Array(4097*4);
  for(let i=0;i<4096;i++)grove.set([(i%64+.995)/64,(i>>6)/64,23,.4],i*4);
  grove.set([.9999,.99,23,.8],4096*4);
  accept(west,{pixels,mesh:new Float32Array(),trees:grove});
  const roots=west.trees.attributes.pos.data;
  assert(roots.isInstancedInterleavedBuffer);
  const planted=roots.array;
  assert.equal(planted.length,grove.length);
  pose.flight.ox=pose.flight.x=1.005;
  let visibleTrees,disposed=false;
  for(const [y,index] of [[1.50,2111],[1.25,1087],[1.99,4096],[1.50,2111]]){
    pose.flight.oy=pose.flight.y=y;
    draws.clear();draw(45);
    const batches=[...draws.get('districts')].filter(g=>g.isInstancedBufferGeometry);
    assert.equal(batches.length,1);
    const [batch]=batches,start=batch.attributes.pos.offset/4;
    assert(batch.instanceCount<=512,'skip roots above and below the visible strip');
    const sorted=planted.findIndex((x,i)=>i%4===0&&x===grove[4*index]&&planted[i+1]===grove[4*index+1])/4;
    assert(start<=sorted&&sorted<start+batch.instanceCount&&start+batch.instanceCount<=4097);
    assert.equal(batch.attributes.pos.data,roots);
    assert.equal(batch.index,west.trees.index);
    assert(draws.get('district-shadow').has(west.trees));
    assert.equal(west.trees.instanceCount,4097);
    assert.equal(west.trees.drawRange.count,west.trees.index.count,'restore the entire canopy after shadow rendering');
    if(!visibleTrees){
      visibleTrees=batch;visibleTrees.addEventListener('dispose',()=>disposed=true);
      roots.onUploadCallback();assert.equal(roots.array,null);
    }else assert.equal(batch,visibleTrees);
  }
  // Follow the dynamic profile buffer through pans and a return. Mirror
  // only the ranges sent to the GPU, including after an unchanged frame.
  const uploaded=new Float32Array(grove.length);
  pose.flight.street.height=330;
  for(const y of [1.50,1.25,1.99,1.50]){
    pose.flight.oy=pose.flight.y=y;
    draws.clear();draw(45);
    const batch=west.trees.profiles,attr=batch.attributes.pos,n=4*batch.instanceCount;
    assert(draws.get('districts').has(batch)&&n>0&&n<grove.length);
    for(const {start,count} of attr.updateRanges)uploaded.set(attr.array.subarray(start,start+count),start);
    attr.clearUpdateRanges();
    assert(uploaded.subarray(0,n).every((value,i)=>value===attr.array[i]),'all changed roots reached the GPU');
    const version=attr.version;
    draw(45);
    assert.equal(attr.version,version,'unchanged profile selection');
    assert.equal(west.trees.instanceCount,4097);
  }
  pose.flight.street.height=15;
  discard(west);delete west.trees;assert(disposed);
  pose.flight.ox=pose.flight.x=1.1;
  // Detail is shared across the full window. At the western seam, both
  // objects must fade with their road until the adjacent tile arrives.
  const tile=creation.tiles.get('14/1/1');
  // Alternate a hidden row with the region directly below the lens.
  // The final three vertices form a partial group. Keep order, skip the
  // hidden vertices, and check the independent shadow ranges.
  const {step}=buildingGroups(new Float32Array());
  const groupedTile={...tile,counts:{...tile.counts,tallest:8}};
  creation.tiles.set('14/1/1',groupedTile);
  function grouped(n,hidden=.87){
    const mesh=new Float32Array((n*step+3)*8);
    for(let i=0;i<mesh.length;i+=8){
      mesh[i]=Math.floor(i/(step*8))%2?hidden:.1;
      mesh[i+1]=pose.flight.oy-1;
      mesh[i+2]=i%24===0?8:3;
    }
    const groups=buildingGroups(mesh);
    assert.equal(groups.bounds.at(-1),8);
    accept(groupedTile,{mesh,pixels,contact,groups,trees:new Float32Array()});
    ranges=shadowRanges=null;draws.clear();draw(45);
  }
  grouped(4);
  assert.deepEqual(ranges,[[0,step],[step*2,step],[step*4,3]]);
  assert.deepEqual(shadowRanges,ranges);
  // The footprint misses the mask at x=.21875. Its 8 m roof casts
  // into the mask from the east but not from the west.
  grouped(2,.222);
  assert.deepEqual(ranges,[[0,step],[step*2,3]]);
  assert.equal(shadowRanges,null);
  assert(draws.get('district-shadow').has(groupedTile.blocks));
  draw(-45);
  assert.deepEqual(shadowRanges,[[0,step],[step*2,3]]);
  grouped(16);
  assert.deepEqual(shadowRanges,ranges);
  assert.equal(ranges.length,8,'limit separate draws on drivers without multi-draw');
  assert(!draws.get('districts')?.has(groupedTile.blocks));
  assert.equal(ranges.reduce((n,r)=>n+r[1],0),9*step+3,'keep seven gaps without losing the partial group');
  for(let i=0;i<=16;i+=2)assert(ranges.some(([a,n])=>a<=i*step&&a+n>=i*step+(i===16?3:step)));
  discard(groupedTile);creation.tiles.set('14/1/1',tile);
  pose.flight.ox=pose.flight.x=1.003;
  tile.props=new Float32Array([.003,.5,0,.4,.004,.499,0,2.1]);
  draws.clear();draw();
  const props=draws.get('street-objects');
  assert.equal(props?.size,2);
  assert.equal(creation.stats().cars,1);assert.equal(creation.stats().lamps,1);
  let freed=0;
  for(const g of props){
    g.addEventListener('dispose',()=>freed++);
    assert(g.isInstancedBufferGeometry&&g.instanceCount===1);
    const data=g.attributes.base.data;
    assert.equal(data.usage,THREE.DynamicDrawUsage);
    assert.equal(data.array[2],-15);assert.equal(data.array[3],1);
  }
  draws.clear();west.born=0;draw();
  assert(!draws.has('street-objects'));west.born=1;
  // The closest car is inserted last in a saturated batch.
  tile.props=new Float32Array(97*4);
  for(let i=0;i<96;i++)tile.props.set([.008,.5,0,.2],i*4);
  tile.props.set([.003,.5,0,.7],96*4);
  draws.clear();draw();
  assert.equal(creation.stats().cars,96);
  const cars=[...draws.get('street-objects')][0];
  assert(props.has(cars));
  assert(cars.attributes.base.data.array.some((v,i)=>i%8===7&&Math.abs(v-.7)<1e-5));
  draws.clear();options.buildings=false;draw();assert(!draws.has('street-objects'));
  options.buildings=true;pose.flight.street.height=260;draw();assert(!draws.has('street-objects'));
  delete tile.props;
  options.terrain=100;pose.flight.ox=pose.flight.x=1.5;
  delete pose.flight.street;draw();assert(covers());assert.equal(weather[3],1);
  {
    const centre=creation.tiles.get('14/1/1'),saved=centre.occupied;
    centre.counts.buildings=0;
    draw();assert(!covers());assert.equal(weather[3],0,'a country road must not hide the meadow');
    centre.counts.buildings=1;
    centre.occupied=new Uint16Array(16);
    centre.occupied[7]=centre.occupied[8]=3<<7;
    draw();assert(!covers());assert.equal(weather[3],0,'an isolated farmhouse must keep the terrain');
    pose.flight.street=lens;
    draw();assert(!covers());assert.equal(weather[3],0,'the street lens must keep the same countryside');
    const base={trees:centre.trees,crowns:centre.crowns,span:centre.span,dry:centre.dry};
    const roots=new Float32Array(110*4);
    for(let i=0;i<110;i++)roots.set([.48+i%11*.004,.48+(i/11|0)*.004,15,.3],4*i);
    Object.assign(centre,{trees:{zones:[{x0:.48,y0:.48,x1:.52,y1:.52,roots}]},crowns:true,span:1600});
    pose.flight.street={...lens,height:1.8};
    assert(covers(),'a loaded, dense forest can use the local skyline at ground level');
    pose.flight.street.weight=.35;
    assert(covers(),'pinch must not trace a second landscape beneath a resident forest');
    pose.flight.street.weight=1;
    centre.dry=new Uint8Array(13*13);
    assert(!covers(),'preserve the underlying sea on the shore');
    centre.dry=base.dry;
    pose.flight.street.height=70;
    assert(!covers(),'the world is still visible above the canopy');
    Object.assign(centre,base);
    delete pose.flight.street;
    centre.occupied=saved;
    draw();assert(covers(),'a continuous built-up area still replaces the horizon');
  }
  pose.flight.D=74/2e7;draw();assert(!covers());assert.equal(weather[3],.5);
  const district=creation.tiles.get('14/1/1').counts,original={...district};
  Object.assign(district,{buildings:70,roads:80});
  for(const d of [65,145]){
    pose.flight.D=d/2e7;draw();assert(covers(),'fully loaded close city should skip the terrain');
  }
  pose.flight.D=246/2e7;draw();assert(covers(),'fully built district still traces hidden terrain');
  pose.flight.D=360/2e7;draw();assert(!covers());assert(weather[3]>0&&weather[3]<1);
  pose.flight.D=520/2e7;draw();assert.equal(weather[3],0);
  // Keep the horizon and the sea while culling rows under fully painted
  // streets. This camera is still above the opaque district sky.
  const overhead={...pose,a:0,s:1,c:0,flight:{...pose.flight,x:1.5,y:1.5,ox:1.5,oy:1.5,
    D:360/2e7,scale:53000,alt:220/2e7}};
  const hidden=()=>creation.coveredRows(overhead,options,53000,540);
  terrain(new Uint8Array(pixels.length).fill(128));
  assert.equal(hidden(),0,'no coverage proof from an older worker');
  for(const t of creation.tiles.values())t.counts.cutouts=new Uint16Array(16);
  assert.equal(hidden(),540);
  catalogue.pending=true;
  assert.equal(hidden(),0,'catalogue load can suppress the district draw');
  catalogue.pending=false;
  options.onlineCities=true;
  assert.equal(hidden(),0,'changing providers resets the tile window');
  delete options.onlineCities;
  const replacing=creation.tiles.get('14/1/1');
  replacing.relief=true;replacing.reliefSource='old';
  assert.equal(hidden(),0,'the fallback DEM will change before draw');
  delete replacing.relief;delete replacing.reliefSource;
  const isolatedHeight=(x,y,metres)=>{
    const data=new Uint8Array(pixels.length);
    for(let i=0;i<data.length;i+=4)data[i]=128;
    data[4*(y*192+x)]=128+metres/256;
    terrain(data);
  };
  isolatedHeight(12,12,4096);
  assert.equal(hidden(),540,'a distant peak cannot clip a level street at the eye');
  overhead.flight.x0=3200;
  assert.equal(hidden(),0,'extreme off-axis lens exceeds the near-plane bound');
  overhead.flight.x0=400;
  isolatedHeight(12,12,-4096);
  assert.equal(hidden(),0,'a distant valley still bounds the longest ray');
  isolatedHeight(96,96,4096);
  assert.equal(hidden(),0,'a local cliff can reach the near plane');
  // The same opaque streets on a plateau still fully obscure the world.
  const plateau=new Uint8Array(pixels.length);
  for(let i=0;i<plateau.length;i+=4)plateau[i]=144; // +4096 m
  terrain(plateau);
  const above=alt=>creation.draw({...overhead,flight:{...overhead.flight,alt:alt/2e7}},options,{sun:{lat:0,lon:0}},53000);
  above(220);
  assert.equal(eye[2],4316);assert.equal(aerial,0);assert.equal(hidden(),540);
  above(1875);assert(Math.abs(aerial-.5)<1e-8);
  above(3200);assert.equal(aerial,1);
  // At altitude the same radial range applies to a building, its road
  // and the land underneath, inside the otherwise rectangular 3x3 grid.
  const wide={...overhead,flight:{...overhead.flight,D:1600/2e7,alt:900/2e7}};
  creation.draw(wide,options,{sun:{lat:0,lon:0}},53000);
  assert(Math.abs(focus[2]-1/1.16**2)<1e-8,'bound the visible district at altitude');
  terrain(new Uint8Array(pixels.length).fill(128));above(220);
  // The inset and the base tile must independently cover the ground.
  overhead.flight.D=235/2e7;above(220);
  const firstInset=stale;
  firstInset();assert.equal(hidden(),0,'no coverage proof from an older inset');
  firstInset(true);assert.equal(hidden(),540,'opaque inset can fade over solid streets');
  district.cutouts[8]=1<<8;
  assert.equal(hidden(),0,'an opaque inset cannot hide a base cutout during the fade');
  district.coast=true;
  assert.equal(hidden(),540,'the district shader fills a known sea cutout with water');
  delete district.coast;
  replacing.dry=new Uint8Array(169).fill(1);
  assert.equal(hidden(),540,'a known dry cutout renders opaque land');
  delete replacing.dry;
  district.cutouts[8]=0;
  overhead.flight.ox=1.55;above(220);
  assert.notEqual(stale,firstInset);
  assert.equal(hidden(),540,'pending refocus still uses the previous opaque upload');
  stale(false);assert.equal(hidden(),0,'restore the world as soon as the coast arrives');
  firstInset(true);assert.equal(hidden(),0,'a late inset must not overwrite coastal coverage');
  overhead.flight.ox=1.5;above(220);
  assert.equal(hidden(),0,'keep the current coast until opaque pixels are uploaded');
  stale(true);assert.equal(hidden(),540);
  overhead.flight.D=360/2e7;above(220);
  const turn=.49;
  overhead.c=Math.cos(turn);overhead.s=Math.sin(turn);
  const rows=hidden();
  assert(rows>0&&rows<540,'grazing rays still need the world');
  overhead.a=2.3;assert.equal(hidden(),rows);
  district.cutouts[8]=1<<8;assert.equal(hidden(),0,'one transparent cell at the eye');
  district.cutouts[8]=0;
  overhead.flight.ox=1.99;
  const adjoining=creation.tiles.get('14/2/1'),born=adjoining.born;
  adjoining.born=now-300;assert.equal(hidden(),0,'neighbour still fading in');
  adjoining.born=born;overhead.flight.ox=1.5;
  overhead.flight.left++;assert.equal(hidden(),0,'stale tile window');
  overhead.flight.left--;overhead.flight.D=701/2e7;
  assert.equal(hidden(),0,'projection still changing');
  overhead.flight.D=360/2e7;terrain(pixels);
  assert.equal(hidden(),0,'rugged terrain could clip the near plane');
  for(const t of creation.tiles.values())delete t.counts.cutouts;
  Object.assign(district,original);
  pose.flight.D=25/2e7;pose.flight.ox=1.94;
  creation.tiles.get('14/2/1').born=0;draw();
  assert.deepEqual(neighbors.get('1/1'),[1,1,0,1],'feather only the missing east neighbor');
  assert(!covers());assert.equal(weather[3],0,'do not skip world over missing streets');
  pose.flight.left++;assert(!covers(),'a previous window cannot cover the new position');
  // Odesa, latitude 46.42. These offshore eyes are only 34 cm apart
  // but their centre tiles hold 1197 buildings and zero, respectively.
  creation.tiles.clear();
  for(const x of [9592.9999,9593.0001]){
    const left=Math.floor(x)-1;
    Object.assign(pose.flight,{left,top:5800,x,y:5801.17908253,ox:x-left,oy:1.17908253,
      D:245/2e7,span:1686.18,m:[1686.18,0,0,1686.18]});
    creation.tiles.clear();
    for(let i=left;i<left+3;i++)for(let j=5800;j<5803;j++){
      const key='14/'+i+'/'+j,land=i===9592;
      const dry=Uint8Array.from({length:169},(_,p)=>land&&p%13<8?1:0);
      seeds.add(key);
      creation.tiles.set(key,{x:i,y:j,born:1,dry,occupied:new Uint16Array(16).fill(land?0x7ff:0),
        counts:{roads:land?603:0,buildings:land?1197:0}});
    }
    draw();assert(!covers());assert.equal(weather[3],0);
    // Removing only the coast mask must still respect the occupied cells.
    for(const t of creation.tiles.values())delete t.dry;
    draw();assert(!covers());assert.equal(weather[3],0);
  }
  // A diagonal turn just west of that seam put the eye on the last dry
  // sample while part of the footprint was already over open water.
  const opacity=(x,shore=10)=>{
    const left=Math.floor(x)-1;
    creation.tiles.clear();
    for(let i=left;i<left+3;i++)for(let j=5800;j<5803;j++){
      const key='14/'+i+'/'+j;
      const dry=Uint8Array.from({length:169},(_,p)=>Number((i-9592)*8+p%13<shore));
      seeds.add(key);
      creation.tiles.set(key,{x:i,y:j,born:1,dry,occupied:new Uint16Array(16).fill(0xffff),
        counts:{roads:603,buildings:1197}});
    }
    Object.assign(pose.flight,{left,x,ox:x-left,D:245/2e7});
    draw();return weather[3];
  };
  assert.equal(opacity(9592.86781268),0,'keep the water pass during a coastal turn');
  assert(!covers());
  pose.flight.street={...lens,height:1.75,weight:1};
  assert.equal(opacity(9592.86781268),0,'a dense port does not replace the sea in street view');
  assert.equal(opacity(9592.5),1,'keep the local sky once inland');
  delete pose.flight.street;
  assert.equal(opacity(9593.001),0);
  assert.equal(opacity(9592.9999,11),0);
  assert.equal(opacity(9593.0001,11),0);
  assert.equal(opacity(9592.5),1);
  let last=0;
  for(let i=0;i<=40;i++){
    const weight=opacity(9592.875-i/256);
    assert(weight>=last&&weight-last<.15,'coast must fade continuously');
    last=weight;
  }
  assert.equal(last,1);
  creation.stop();assert.equal(allocated,0);
  const before=updates;
  pose.flight.left=pose.flight.top=0;
  seeds.add('14/1/1');
  creation.prime(0,0,options);creation.prime(0,0,options);
  assert.equal(updates,before+1,'only one city window at startup');
  assert.equal(creation.current(),null,'do not publish a view during startup');
  const firstTile={x:1,y:1,slot:0,counts:{buildings:0,roads:1}};
  creation.tiles.set('14/1/1',firstTile);
  assert(creation.awaitingCenter());
  firstTile.error=true;assert(!creation.awaitingCenter());firstTile.error=false;
  accept(firstTile,{pixels,mesh:new Float32Array(),trees:new Float32Array(),contact});
  firstTile.born=now;
  assert(!creation.awaitingCenter());
  catalogue.pending=true;
  Object.assign(pose.flight,{x:1.5,y:1.5,ox:1.5,oy:1.5,D:1100/2e7});
  chunkAlpha=0;
  draw();
  assert(creation.current(),'a slow place index must not hide the linked city');
  assert.equal(creation.current().level,1,'no climb from a flat DEM on the first frame');
  assert(!holdingTerrain(),'a direct link has no hidden flight');
  assert.equal(chunkAlpha,1,'a prepared street must start fully visible');
  pose.flight.left++;
  draw();
  assert.equal(creation.current(),null,'never reuse the linked city in another window');
  assert.equal(updates,before+1,'wait for outlines before starting a new district');
  catalogue.pending=false;
  creation.dispose();assert.equal(allocated,0);assert.equal(creation.rise(1,1),0);
  creation.prime(0,0,options);assert.equal(allocated,0);
  assert.equal(released,3);assert.equal(freed,2);assert.equal(materials.size,0);
  console.log('OK —',points.length**2,'camera heights, shadows, lamps, street continuity, offline coverage, GL release');
}
test().catch(error=>{console.error(error);process.exitCode=1});
