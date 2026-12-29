'use strict';
// Offline regression checks. Run with Node from any directory.
const fs=require('node:fs'),assert=require('node:assert/strict');
const Carto=require('../projection.js');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const areas=Function(read('areas')+';return AREAS')();
assert.equal(Object.keys(areas).length,250);
for(const [code,a] of Object.entries(areas))if(code!=='ATA')assert(Math.abs(a.errorPct)<.1,code);
const controls=require('./areas.json');
for(const [code,value] of Object.entries(controls))assert.deepEqual(value,areas[code]);
let last=-1;
for(let i=0;i<=1800;i++){
  const lat=90-.1*i,r=Carto.radius(lat);
  assert(r>last);last=r;
  assert(Math.abs(Carto.latitude(r)-lat)<1e-6);
  for(let l=-180;l<=180;l+=6){
    const a=Carto.forward(lat,l);
    assert(Math.abs(l-Carto.inverse(lat,a))<.00001);
  }
}
const grid=Carto.grid();
for(let j=0;j<Carto.H;j++){
  let prev=-181;
  for(let i=0;i<Carto.W;i++){
    const x=i*360/(Carto.W-1)-180+grid[j*Carto.W+i];
    assert(x>prev&&Math.abs(grid[j*Carto.W+i])<90);prev=x;
  }
}
const {project,pickPoint,viewFrame}=Function('Carto','const OUTER_RATIO=Carto.OUTER_RATIO;\n'+read('scene')+'\n'+read('flight')+
  '\nconst gpu=true,tiled=()=>true,o={terrain:100},innerWidth=1200,innerHeight=700;return {project,pickPoint,viewFrame}')(Carto);
for(let [lat,lon] of [[70,-42],[27.81,86.92],[-20,115],[36,-118],[-45,178],[-15,-174]]){
  const [tx,ty]=Carto.xy(lat,lon);
  for(const yaw of [-175,-28,0,45,148])for(const tilt of [7,23,58,90])for(const zoom of [1,5,40,1000]){
    const rad=tilt*Math.PI/180;
    const v=viewFrame({tx,ty,yaw,zoom},450,Carto.OUTER_RATIO,600,320,Math.sin(rad),Math.cos(rad));
    v.r*=Carto.OUTER_RATIO;v.adjusted=true;
    const center=project(v,lat,lon);
    assert(Math.hypot(center[0]-600,center[1]-320)<1e-5);
    const p=pickPoint(v,621,335);
    if(p){
      const q=project(v,p.lat,p.lon);
      assert(Math.hypot(q[0]-621,q[1]-335)<.03,JSON.stringify({p,q,lat,lon,yaw,tilt,zoom}));
    }
  }
}
console.log('OK — monotonic projection, inverse, area controls, 480 camera poses');
const Hive=require('../hive.js');
const {rimPosition,rimPlaces,projectXY,screenToDisk,ridgesAt}=Function('Carto','Hive',
  'const OUTER_RATIO=Carto.OUTER_RATIO;\n'+read('scene')+'\n'+read('flight')+
  '\nreturn {rimPosition,rimPlaces,projectXY,screenToDisk,ridgesAt}')(Carto,Hive);
assert.equal(rimPlaces.length,18);
for(const [name,x,y] of rimPlaces){
  const [tx,ty]=rimPosition(x,y);
  assert(Math.hypot(tx,ty)>1 && Math.hypot(tx,ty)*Carto.OUTER_RATIO<1,name);
  const radius=Hive.chartRadius(tx,ty,Math.hypot(tx,ty)*Carto.OUTER_RATIO,true);
  assert(Math.abs(radius-Math.hypot(x-444,y-447)/448)<1e-10,name+' lost its map position');
  const h=ridgesAt(tx,ty);
  assert(h>=0&&h<=1&&Math.abs(h-ridgesAt(tx+1/32,ty-1/32))<1e-6);
  for(const yaw of [0,52,175])for(const tilt of [15,90]){
    const angle=tilt*Math.PI/180;
    const v=viewFrame({tx,ty,yaw,zoom:8},450,Carto.OUTER_RATIO,600,320,Math.sin(angle),Math.cos(angle));
    v.r*=Carto.OUTER_RATIO;
    const [u,w]=projectXY(v,tx,ty);
    assert(Math.hypot(u-600,w-320)<1e-6,name);
    const hit=screenToDisk(v,u,w);
    assert(Math.hypot(tx-hit[0],ty-hit[1])<1e-6,name);
  }
}
console.log('OK — 18 exterior destinations, 108 views, periodic ridge texture');

// Regenerate independently of the Node module cache. The terrain builder
// and the browser must agree on both sites and displaced boundaries.
const repeat=Function('module',read('hive')+';return Hive')();
assert.deepEqual(repeat.sites,Hive.sites);
assert.deepEqual(repeat.cells,Hive.cells);
assert.equal(Hive.cells.length,37);
assert.equal(new Set(Hive.cells.map(c=>c.id)).size,37);
assert.equal(Hive.nearest(0,0).id,0);
const sides=[],steps=12;
let worstBow=0,worstTurn=0;
for(const cell of Hive.cells){
  const {edge,x,y,id}=cell;
  assert.equal(Hive.nearest(x,y).id,id);
  assert(edge.length>=3*steps&&edge.length%steps===0);
  assert(edge.every(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)));
  for(let i=0;i<edge.length;i+=steps){
    const points=Array.from({length:steps+1},(_,j)=>edge[(i+j)%edge.length]);
    // Measure the path only between triple junctions. A corner is real,
    // a kink or a loop halfway along a salt polygon is a regression.
    const [x0,y0]=points[0], dx=points[steps][0]-x0,dy=points[steps][1]-y0;
    const chord2=dx*dx+dy*dy;
    let previous=0;
    for(let j=1;j<steps;j++){
      const [x,y]=points[j],[a,b]=points[j-1],[u,v]=points[j+1];
      const position=((x-x0)*dx+(y-y0)*dy)/chord2;
      assert(position>previous&&position<1,'folded ice path in cell '+id);
      previous=position;
      const bow=Math.abs((x-x0)*dy-(y-y0)*dx)/chord2;
      const turn=Math.atan2(Math.abs((x-a)*(v-y)-(y-b)*(u-x)),(x-a)*(u-x)+(y-b)*(v-y));
      worstBow=Math.max(worstBow,bow);
      worstTurn=Math.max(worstTurn,turn*180/Math.PI);
    }
    sides.push({cell,points});
  }
}
assert(worstBow>.01&&worstBow<.04,'salt paths lost their slight curvature');
assert(worstTurn<5,'sharp kink between salt junctions');
console.log('OK — salt paths, maximum bow', (100*worstBow).toFixed(2)+'%, peak turn',worstTurn.toFixed(2)+'°');
// A shared side must be traced in opposite directions by its neighbours.
const samePoint=([x,y],[u,v])=>Math.hypot(x-u,y-v)<1e-7;
const contacts=new Set();
for(const {cell,points} of sides){
  const opposite=sides.filter(s=>samePoint(s.points[0],points[steps])&&samePoint(s.points[steps],points[0]));
  if(!opposite.length)continue; // outside perimeter
  assert.equal(opposite.length,1);
  const other=opposite[0];
  assert.notEqual(cell.id,other.cell.id);
  assert(points.every((p,j)=>samePoint(p,other.points[steps-j])));
  const [x,y]=points[steps/2];
  assert.equal(Hive.nearest(.9*x+.1*cell.x,.9*y+.1*cell.y).id,cell.id);
  if(cell.id<other.cell.id)contacts.add(cell.id+'-'+other.cell.id);
}
assert.equal(contacts.size,90);
assert.deepEqual([...new Set(Hive.cells.map(c=>c.edge.length/steps))].sort(),[4,5,6,7]);
const cellAreas=Hive.cells.map(c=>c.edge.reduce((s,[x,y],i)=>{
  const [a,b]=c.edge[(i+1)%c.edge.length];
  return s+.5*(x*b-a*y);
},0));
assert(Math.min(...cellAreas)>0&&Math.max(...cellAreas)>1.65*Math.min(...cellAreas));
const {shellMesh,shellShape,contact,shellAltitude}=Function('Hive',read('shells')+';return {shellMesh,shellShape,contact,shellAltitude}')(Hive);
assert.deepEqual([...new Set(Hive.cells.slice(1).map(c=>c.belts))].sort(),[0,1,2,3]);
const joints=new Map();
let sharedNodes=0;
for(const cell of Hive.cells){
  const {rows,apex,bases,R,radii}=shellShape(cell);
  assert.equal(apex[2],1);
  assert(contact>0);
  for(const [i,[x,y]] of cell.edge.entries()){
    assert.deepEqual(rows.at(-1)[i],[x,y,0]);
    // Foot and lower pane must both follow the ice. Only the bevel at
    // the roof still follows the straight, undisplaced bisector.
    const [u,v,z]=rows.at(-2)[i],[dx,dy]=Hive.offset(x,y);
    assert(u===x&&v===y&&z===contact);
    for(const j of [-3,-4]){
      const [a,b]=rows.at(j)[i];
      assert(Math.hypot(a-x-dx,b-y-dy)<1e-6);
    }
    const [sx,sy,sz]=rows.at(-4)[i];
    const d2=(sx-cell.x)**2+(sy-cell.y)**2;
    assert.equal(R,Hive.cells[0].filmRadius);
    const free=1+(Math.sqrt(R*R-d2)-R)/shellAltitude;
    assert(Math.abs((sz-contact)/(free-contact)-.55)<1e-6,'pinned pane height');
    const rho=radii[i];
    assert(rho>Math.sqrt(d2)&&rho<R,'pinned cap curvature');
    assert(Math.abs(d2+(rho+(sz-1)*shellAltitude)**2-rho*rho)<1e-6,'shared circular seam');
    for(const scale of [.25,1,1.6]){
      const joint=bases.at(-3)[i]+rows.at(-3)[i][2]*shellAltitude*scale;
      assert(joint>bases.at(-2)[i]+contact*shellAltitude*scale,'inverted pane');
    }
    let r0=0,z0=1,slope=0;
    for(const row of rows.slice(0,-3)){
      const [a,b,h]=row[i],r=Math.hypot(a-cell.x,b-cell.y),s=(z0-h)/(r-r0);
      assert(r>r0&&s>slope,'shoulder must roll continuously towards the glass');
      r0=r;z0=h;slope=s;
    }
    const key=[Math.fround(x),Math.fround(y)].join('/');
    const seam=rows.slice(-4).map((row,k)=>[...row[i],bases.at(k-4)[i]].map(Math.fround));
    if(joints.has(key)){assert.deepEqual(joints.get(key),seam);sharedNodes++}
    else joints.set(key,seam);
  }
  for(const row of rows.slice(0,-3))for(const [i,[x,y,z]] of row.entries()){
    assert(z>contact&&z<apex[2]);
    const d2=(x-cell.x)**2+(y-cell.y)**2;
    const rho=radii[i];
    assert(Math.abs(d2+(rho+(z-1)*shellAltitude)**2-rho*rho)<1e-6,'pinned meridian radius');
    for(const b of Hive.sites)assert(d2<=(x-b.x)**2+(y-b.y)**2+1e-6,'cap crosses shared pane');
  }
}
assert(sharedNodes>contacts.size*(steps-1));
const {data,indices,batches}=shellMesh(Hive.cells);
assert(data.length>0&&data.length%6===0&&data.every(Number.isFinite));
for(let i=0;i<data.length;i+=6){
  assert(Math.abs(Math.hypot(data[i+3],data[i+4],data[i+5])-1)<1e-5,'shell normal '+i/6);
}
assert(indices.every(i=>Number.isInteger(i)&&i>=0&&i<data.length/6));
assert.deepEqual(new Set(batches.map(b=>b.cell.id)),new Set(Hive.cells.map(c=>c.id)));
let used=0;
for(const b of batches){
  assert.equal(b.offset,used*indices.BYTES_PER_ELEMENT);
  assert(b.count>0&&b.count%3===0&&Number.isFinite(b.extent)&&b.extent>0);
  used+=b.count;
}
assert.equal(used,indices.length);
console.log('OK — 37 repeatable cells, 90 shared ice boundaries, shell geometry and normals');
const cavernMesh=Function('Hive',read('cavern')+';return cavernMesh')(Hive);
const cavern=cavernMesh();
assert(cavern.vertices.every(Number.isFinite));
assert(cavern.indices.every(i=>i<cavern.vertices.length/8));
assert.equal(cavern.indices.length,cavern.full);
assert.equal(cavern.full,448*112*6);
assert.equal(cavern.full%3,0);
for(let i=0;i<cavern.vertices.length;i+=8)
  assert(Math.abs(Math.hypot(...cavern.vertices.subarray(i+3,i+6))-1)<1e-5);
console.log('OK — fixed cavern triangles',cavern.full/3);
// All paired contacts retain identical height in the basin. Undo projection
// from several directions and check the recovered ground point at the rim.
assert.equal(Hive.lift(1,0),0);
assert(Math.min(...Hive.perimeter)>6.4 && Math.max(...Hive.perimeter)<Hive.span);
assert(Math.max(...Hive.perimeter)-Math.min(...Hive.perimeter)>1.5);
let picks=0;
for(const a of [0,.36,1.22,2.8,4.2,5.77])for(const tilt of [23,44,54,80,90]){
  const s=Math.sin(tilt*Math.PI/180),c=Math.cos(tilt*Math.PI/180);
  for(const cell of Hive.cells)for(const [x,y] of cell.edge){
    const shift=Hive.lift(x,y)*c/s;
    const [u,v]=Hive.unbend(x-shift*Math.sin(a),y-shift*Math.cos(a),{a,s,c});
    assert(Math.hypot(u-x,v-y)<1e-6,'bowl inverse');
    picks++;
  }
}
let height=0;
for(let i=0;i<Hive.perimeter.length;i++){
  const offset=8*i;
  const r=Math.hypot(cavern.vertices[offset],cavern.vertices[offset+1]);
  assert(r>Hive.perimeter[i]-.21,'foot cuts shelf');
  assert(Math.abs(cavern.vertices[offset+2]-Hive.lift(r,0))<1e-5);
  height+=cavern.vertices[offset+8*448*60+2]-cavern.vertices[offset+2];
}
assert(height/Hive.perimeter.length>3.4);
console.log('OK — basin projection, wall contact, deep rim,',picks,'pick rays');
// Independent water levels and spill heights for all shared boundaries.
const {waterPlanes,basinGrid}=Function(read('basins')+';return {waterPlanes,basinGrid}')();
const water=waterPlanes(Hive.cells);
let index=0;
for(const cell of Hive.cells.slice(1)){
  for(const [x,y] of cell.edge){
    for(let n=0;n<3;n++,index+=3)
      assert(Math.abs(water[index+2]-cell.water)<1e-6,'sloping water surface');
    assert(Hive.crest(x,y)>cell.water,'submerged membrane');
  }
}
assert.equal(index,water.length);
for(const n of [9,14,20,22,32,56]){
  const {vertices,indices}=basinGrid(n);
  assert(indices.length===n*n*6&&indices.every(i=>i<vertices.length/2));
}
const region=Function(read('arctic')+';return tileRegion')();
const view={x:256,y:256,r:256};
assert.deepEqual(region([{x:1,y:0,z:2,factor:1}],view,512,512),{x:124,y:0,w:136,h:132});
assert.equal(region([{x:0,y:0,z:0,factor:1}],view,512,512),null);
assert.equal(region([{x:0,y:0,z:5,factor:10}],view,512,512),null);
console.log('OK — 36 independent water planes, 6 mesh densities, clipped texture uploads');
const terrainField=Function('Carto',read('polar')+';return polarRelief')(Carto);
const micro=new Uint8Array(512*512).map((_,i)=>i&255);
const field=terrainField.texture(micro,grid,new Uint8Array(micro.length));
let countStretch=0,countPeak=0;
for(let i=0;i<micro.length;i++){
  assert.equal(field[i*4],micro[i]);
  if(field[i*4+3]>128)countStretch++;
  if(field[i*4+1])countPeak++;
}
assert(countStretch>1000&&countPeak>1000);
console.log('OK — projected weather footprints and polar relief',countStretch,countPeak);
for(const m of fs.readFileSync(__dirname+'/../index.html','utf8').matchAll(/script defer src="([^"]+).js"/g)){
  new (require('node:vm').Script)(read(m[1]),{filename:m[1]+'.js'});
}
console.log('OK — syntax of all startup scripts');
