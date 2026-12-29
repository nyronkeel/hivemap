'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const Hive=require('../hive.js'),Carto=require('../projection.js');
const read=f=>fs.readFileSync(__dirname+'/../'+f+'.js','utf8');
const {defaults,foreground,hiveVisibility,cellLightDetail,cellLightBudget,cellLightVisibility,cellLightWeight,
  makeCellSkies,updateCellSkies,basinLevels,shellMesh,shellIndexPlan,shellHeights,skyRegions,orbitPoint}=Function('Hive','Carto',[
  'const OUTER_RATIO=Carto.OUTER_RATIO,innerWidth=800,innerHeight=600;',
  ...['scene','flight','shells','basins','cell-lights','cell-sky'].map(read),
  'drawSun.face={};',
  'const defaults='+read('app').match(/const defaults\s*=\s*(\{[\s\S]*?\n\});/)[1],
  'return {defaults,foreground,hiveVisibility,cellLightDetail,cellLightBudget,cellLightVisibility,cellLightWeight,makeCellSkies,updateCellSkies,basinLevels,shellMesh,shellIndexPlan,shellHeights,skyRegions,orbitPoint}'
].join('\n'))(Hive,Carto);
const o={...defaults,hiveFade:1},ratio=123/448;
const view=zoom=>({zoom,a:0,s:1,c:0,flight:{ratio,ex:0,ey:0,D:3.5/(zoom*ratio),z:0}});
const state=makeCellSkies(),sky={sun:{lat:0,lon:15},moon:{lat:12,lon:195},phase:.45};
const run=(zoom,opts={},visible)=>updateCellSkies(state,view(zoom),{...o,...opts},sky,visible);
assert.equal(state.systems.length,Hive.cells.length);
assert.equal(state.zones.length,82);
const cold=state.systems.filter(s=>!s.bodies.some(b=>b.kind===0)).map(s=>s.cell.id);
assert.deepEqual(cold,[8,11,12,13,14,15,19,24,28,29,32,36]);
function checkClimate(){
  for(const {id} of Hive.cells)assert.equal(state.homes[4*id+3],+cold.includes(id));
}
checkClimate();
const id=basinLevels(Hive.cells,Hive.span,256,true),level=basinLevels(Hive.cells,Hive.span,256);
for(let i=0;i<level.length;i++)assert.equal(state.homes[4*id[i]+2],level[i]);
function density(z){
  const v=view(z),budget=cellLightBudget(cellLightDetail(v,o));
  let sum=0;
  for(let i=0;i<480;i++)sum+=cellLightWeight(budget,i);
  return sum*cellLightVisibility(v,o);
}
let last=0;
for(let i=0;i<500;i++){
  const n=density(.05+.01*i);
  assert(n>=last-1e-6);
  last=n;
}
assert.equal(density(.16),0);
assert(density(.26)>0&&density(.26)<=6);
assert.equal(last,480);
const {systems}=state,stars=systems.reduce((t,s)=>t+s.stars.length,0);
const bodies=systems.reduce((t,s)=>t+s.bodies.length,0);
assert(systems.some(s=>!s.bodies.length));
assert(systems.slice(1).every(s=>s.stars.length>=5&&s.stars.length<=10));
const counts=state.zones.filter(z=>z.index!==2).map(z=>[0,1].map(k=>z.bodies.filter(b=>b.kind===k).length).join('/'));
assert.equal(new Set(counts).size,9);
run(.067);assert(!state.count&&state.strength);checkClimate();
run(.16);assert.equal(state.count,bodies+2);
run(.16,{solidBodies:true});assert.equal(state.count,bodies);
// The CPU overview receives scene options, the foreground only user settings.
// Check both over the central opening and over the shelf during a lateral move.
{
  const points=[true,false].map(isSun=>({isSun,p:[80,80],size:4,fade:1,bloom:0}));
  for(const hive of [true,false])for(const offset of [0,7]){
    const opts={...defaults,hive,dome:false,orbits:false,polarNames:false};
    let previous=0;
    for(let i=0;i<=24;i++){
      const v={...view(Hive.passage.overlay+i*.01),r:80};
      Object.assign(v.flight,{ex:offset/ratio,tx:offset/ratio,ty:0,x0:400,y0:300});
      const hiveFade=hive?hiveVisibility(v):0;
      updateCellSkies(state,v,{...opts,hiveFade,hive:hiveFade>0,homeSky:hive},sky,()=>false);
      const discs=[0,0],ctx={save(){},restore(){},drawImage(){discs[0]=this.globalAlpha}};
      foreground(ctx,v,opts,sky,g=>{discs[1]=g.globalAlpha},0,0,points,false);
      for(let j=0;j<2;j++){
        const pin=j<state.count?state.points[j*8+5]:0;
        assert(Math.abs(pin+discs[j]-1)<1e-6,'duplicated or dimmed central body at '+v.zoom);
      }
      assert(discs[0]>=previous);
      if(!i)assert.equal(discs[0],hive?0:1);
      previous=discs[0];
    }
    assert.equal(previous,1);
  }
}
run(.59);assert.equal(state.count,bodies+stars);
const fixed=state.points.slice();
run(.59,{stars:0});assert.equal(state.count,bodies);
run(.59,{sun:false,moon:false});assert.equal(state.count,stars);checkClimate();
assert(state.lamps.every(x=>x===0));
run(.59,{shading:false},()=>false);assert(!state.count&&!state.strength);checkClimate();
run(1,{hive:false,hiveFade:0,homeSky:true});assert.equal(state.count,5);
assert(state.central.some(x=>x!==0)&&state.lamps.subarray(32).every(x=>x===0));
// A labelled mobile overview. The first outer Sun passes in front
// of the central dome without dimming as it crosses the label margin.
{
  const a=-12*Math.PI/180,s=Math.sin(39*Math.PI/180),c=Math.cos(39*Math.PI/180);
  const R=183.84*ratio,D=780*1.48/R;
  const v={a,s,c,zoom:1,flight:{ratio,R,D,z:0,ex:D*c*Math.sin(a),ey:D*c*Math.cos(a)}};
  for(let lon=-100;lon<=-65;lon++){
    updateCellSkies(state,v,{...o,hive:false,homeSky:true},{...sky,sun:{lat:-23,lon}});
    assert.equal(state.points[3],1);
    assert.equal(state.points[5],1,'foreground Sun faded at '+lon);
  }
}
run(.59,{outer:false});assert(!state.count&&!state.strength);
run(.59);assert.deepEqual(state.points,fixed);
function within(x,y,edge){
  let inside=false;
  for(let i=0,j=edge.length-1;i<edge.length;j=i++){
    const [a,b]=edge[j],[c,d]=edge[i];
    if((b>y)!==(d>y)&&x<a+(y-b)*(c-a)/(d-b))inside=!inside;
  }
  return inside;
}
const map=skyRegions(state,Hive.span,2048),pixel=v=>Math.floor(1024+1024*v/Hive.span);
for(const z of state.zones){
  if(z.cell.id)assert(map.includes(z.index));
  for(const body of z.bodies)for(let k=0;k<256;k++){
    const [x,y]=orbitPoint(body,k*Math.PI/128,o,shellHeights(o));
    assert(within(x,y,z.edge)&&(!z.hole||!within(x,y,z.hole)),'crossed wall '+[z.cell.id,z.index,k]);
    if(z.cell.id)assert.equal(map[pixel(x)+2048*pixel(y)],z.index,'light territory '+[z.cell.id,z.index,k]);
  }
}

// Intersect each optical centre with its actual shell.
const mesh=shellMesh(Hive.cells),chart=shellMesh(Hive.cells,true);
// A transparent shell must submit identical triangles in identical order
// on the static multi-draw path and the dynamic single-draw fallback.
{
  const {indices,batches}=mesh,unit=indices.BYTES_PER_ELEMENT;
  const {starts,counts,order,pack}=shellIndexPlan(mesh);
  const packet=new indices.constructor(indices.length);
  for(const visible of [batches,[...batches].reverse(),batches.filter(b=>b.serial%3),[],batches]){
    assert(order(visible));
    const size=pack(indices,packet);
    let offset=0;
    visible.forEach((b,i)=>{
      assert.equal(starts[i],b.offset);
      assert.equal(counts[i],b.count);
      const k=b.offset/unit;
      assert.deepEqual(packet.subarray(offset,offset+b.count),indices.subarray(k,k+b.count));
      offset+=b.count;
    });
    assert.equal(size,offset);
    assert(!order(visible.map(({offset,count})=>({offset,count}))),'unnecessary index upload');
  }
}
let gap=Infinity;
function check(tri,x,y,z,h,{data,elevation}){
  for(let i=0;i<tri.length;i+=3){
    const a=6*tri[i],b=6*tri[i+1],c=6*tri[i+2];
    const px=x-data[a],py=y-data[a+1];
    const bx=data[b]-data[a],by=data[b+1]-data[a+1];
    const cx=data[c]-data[a],cy=data[c+1]-data[a+1],d=bx*cy-cx*by;
    if(Math.abs(d)<1e-10)continue;
    const u=(px*cy-py*cx)/d,v=(py*bx-px*by)/d;
    if(u<0||v<0||u+v>1)continue;
    const roof=t=>data[t+2]*h+elevation[t/2];
    const dz=(1-u-v)*roof(a)+u*roof(b)+v*roof(c)-z;
    gap=Math.min(gap,dz);
    assert(dz>0,'light above roof at '+[x,y,z,h,dz]);return;
  }
  assert.fail('light outside cell');
}
for(const shellHeight of [25,100,160])for(let i=0;i<16;i++){
  sky.sun.lon=22.5*i;sky.moon.lon=22.5*i+180;
  run(.59,{shellHeight});
  assert.notDeepEqual(state.points,fixed);
  const heights=shellHeights({...o,shellHeight}),{indices}=mesh;
  let k=0;
  for(const {cell,bodies,stars} of systems){
    const b=mesh.batches[cell.id],start=b.offset/indices.BYTES_PER_ELEMENT;
    const tri=indices.subarray(start,start+b.count);
    for(let n=0;n<bodies.length+stars.length;n++,k+=8){
      const [x,y,z]=state.points.subarray(k,k+3);
      assert(z>cell.water);
      check(tri,x,y,z,heights[0],mesh);
      const depth=bodies[n]?.zone.depth;
      if(depth){
        const roof=cell.id?mesh:chart,{indices}=roof;
        const inner=cell.id?roof.batches.filter(r=>r.kind===1&&r.cell.id===cell.id).at(-depth):roof.batches[0];
        const start=inner.offset/indices.BYTES_PER_ELEMENT;
        check(indices.subarray(start,start+inner.count),x,y,z,heights[inner.kind],roof);
      }
    }
  }
  assert.equal(k,state.count*8);
}
console.log('Cell lighting OK',{systems:systems.length,zones:state.zones.length,bodies,stars,gap,combinations:new Set(counts).size});
