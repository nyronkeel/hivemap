'use strict';
// node source/ice-contacts-check.cjs   (requires dwebp, no browser or GPU)
// Use the shipped lossless bed and the actual indexed dome triangles. A check
// at control points alone misses chords that cut across a narrow inlet.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const Hive=require('../hive.js'),Carto=require('../projection.js');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const basins=read('basins');
const {state,skyRegions,basinRelief,basinRegionSize,basinDetail,basinPatch}=Function('Hive',[read('scene'),basins,read('cell-sky'),
  'return {state:makeCellSkies(),skyRegions,basinRelief,basinRegionSize,basinDetail,basinPatch}'].join('\n'))(Hive);
const ceiling=basinRegionSize({getParameter:()=>Infinity});
assert.equal(basinRegionSize({getParameter:()=>256}),256);
const side=Math.min(ceiling,Number(process.argv[2]||ceiling));
const levels=skyRegions(state,Hive.span,side);
const datum=(x,y)=>{
  const at=t=>Math.max(0,Math.min(side-1,Math.floor((.5+t/(2*Hive.span))*side)));
  return state.meta[4*levels[at(x)+side*at(y)]+2];
};
// Run exactly the elevation transfer in the vertex shader on the decoded
// source DEM. The raw heights remain the optical bathymetry and normals.
const basinZ=Function('mix','max','smoothstep',basinRelief.replace('float basinZ','function basinZ')
  .replace(/float (\w+)\s*=/g,'const $1=').replace(/float /g,'')+';return basinZ')(
  (a,b,t)=>a+(b-a)*t,Math.max,(a,b,v)=>{const t=Math.min(1,Math.max(0,(v-a)/(b-a)));return t*t*(3-2*t)});
for(const cell of Hive.cells.slice(1)){
  const level=datum(cell.x,cell.y),lift=Hive.lift(cell.x,cell.y);
  assert.equal(level,Math.fround(cell.water));
  assert.equal(basinZ(level-.13,0,level,lift),level);
  const km=20000/Carto.OUTER_RATIO;
  for(const [h,ice,maxKm] of [[.093,1,1.23],[.18,0,6.6]]){
    const height=km*(basinZ(level+h,ice,level,lift)-level);
    assert(height>0&&height<maxKm,'excessive in-cell relief');
  }
}
const model=Function('Hive','Carto',[
  'const OUTER_RATIO=Carto.OUTER_RATIO;',
  ...['scene','flight','glacier','shells'].map(read),
  'return {shellMesh,shellIndexPlan,glacierHeight,shelfSample,firstShelf,secondShelf}'
].join('\n'))(Hive,Carto);

const file=__dirname+'/../terrain/basin.webp';
const ppm=execFileSync('dwebp',['-quiet',file,'-ppm','-o','-'],{maxBuffer:16<<20});
const n=2048, header=Buffer.from('P6\n'+n+' '+n+'\n255\n');
assert(ppm.subarray(0,header.length).equals(header),'unexpected basin dimensions');
const bed=ppm.subarray(header.length);
assert.equal(bed.length,n*n*3);
const pitch=2*Hive.span/n;
// Linear filtering of the packed RG channels is linear in elevation too.
function sample(x,y,coverage=false){
  const u=x/pitch+(n-1)/2,v=y/pitch+(n-1)/2;
  const i=Math.floor(u),j=Math.floor(v),t=u-i,s=v-j;
  const at=k=>coverage?bed[k+2]/255:bed.readUInt16BE(k)/16384-.5;
  const row=k=>(1-t)*at(k)+t*at(k+3);
  const k=3*(n*j+i);
  return (1-s)*row(k)+s*row(k+n*3);
}
// Probe the actual submitted triangles. All levels share the same 32-step
// lattice. Between levels each height is a convex blend of the two meshes.
const step=Hive.span/(8*32),half=8*32,width=2*half+1;
const heights=new Float32Array(width*width).fill(NaN);
function z(a,b){
  const k=(b+half)*width+a+half;
  if(Number.isNaN(heights[k])){
    const x=a*step,y=b*step;
    heights[k]=basinZ(sample(x,y),sample(x,y,true),datum(x,y),Hive.lift(x,y));
  }
  return heights[k];
}
function terrain(level){
  const {vertices,indices,stride}=basinPatch(level);
  const bins=Array.from({length:16*16},()=>[]);
  for(let k=0;k<indices.length;k+=3){
    const a=indices[k]*stride,b=indices[k+1]*stride,c=indices[k+2]*stride;
    const ax=32*vertices[a],ay=32*vertices[a+1];
    const bx=32*vertices[b],by=32*vertices[b+1],cx=32*vertices[c],cy=32*vertices[c+1];
    const bin=Math.floor((ax+bx+cx)/6)+16*Math.floor((ay+by+cy)/6);
    bins[bin].push({ax,ay,bx,by,cx,cy,det:(bx-ax)*(cy-ay)-(cx-ax)*(by-ay)});
  }
  return (x,y)=>{
    const u=x/step,v=y/step,i=32*Math.floor(u/32),j=32*Math.floor(v/32);
    const bin=Math.floor((u-i)/2)+16*Math.floor((v-j)/2);
    for(const {ax,ay,bx,by,cx,cy,det} of bins[bin]){
      const dx=u-i-ax,dy=v-j-ay;
      const t=(dx*(cy-ay)-dy*(cx-ax))/det,s=(dy*(bx-ax)-dx*(by-ay))/det;
      if(t>=0&&s>=0&&s+t<=1)
        return (1-t-s)*z(i+ax,j+ay)+t*z(i+bx,j+by)+s*z(i+cx,j+cy);
    }
    assert.fail('missing basin triangle at '+[x,y,level]);
  };
}
const meshLevels=new Set();
for(let r=1;r<=512;r++){
  const detail=basinDetail({flight:{R:r,ratio:1}});
  for(const ratio of [.5,.75,1.5,2])
    assert.equal(basinDetail({flight:{R:r*ratio,ratio}}),detail,'render scale moved an ice rim');
  meshLevels.add(Math.ceil(detail));
}
assert.deepEqual([...meshLevels],[0,1,2]);
const grids=[...meshLevels].map(terrain);

// Each boundary must form one complete cycle in both submission paths.
function perimeter(data,indices){
  const next=new Map();
  for(let k=0;k<indices.length;k+=3)for(let j=0;j<3;j++){
    const a=indices[k+j],b=indices[k+(j+1)%3];
    if(data[6*a+2]!==0||data[6*b+2]!==0)continue;
    assert(!next.has(a),'forked dome boundary');
    next.set(a,b);
  }
  assert(next.size>=12,'missing dome boundary');
  const first=next.keys().next().value;
  let node=first;
  for(let i=0;i<next.size;i++){
    node=next.get(node);
    assert(node!==undefined,'open dome boundary');
    if(node===first)assert.equal(i+1,next.size,'disconnected dome perimeter');
  }
  assert.equal(node,first);
  return next;
}

let count=0,minCoverage=1,clearance=Infinity,minMesh=Infinity,minShelf=1;
const counts=[0,0,0,0],rings=new Uint8Array(Hive.cells.length);
const joins=[new Map(),new Map()],pairs=[new Set(),new Set()];
const panels=[new Map(),new Map()];
for(const chart of [false,true]){
  const {data,elevation,indices,batches}=model.shellMesh(Hive.cells,chart);
  const plan=model.shellIndexPlan({batches}),packet=new indices.constructor(indices.length);
  const visible=[...batches].reverse();
  plan.order(visible);
  assert.equal(plan.pack(indices,packet),indices.length);
  let first=0;
  for(const [index,{cell,kind,count:size}] of visible.entries()){
    counts[kind]++;
    if(kind===1)rings[cell.id]++;
    const start=plan.starts[index]/indices.BYTES_PER_ELEMENT;
    const paths=[packet.subarray(first,first+size)];
    if(!chart)paths.push(indices.subarray(start,start+plan.counts[index]));
    first+=size;
    let fine;
    for(const [path,triangles] of paths.entries()){
      const rim=perimeter(data,triangles);
      if(kind===0){
        const key=i=>[data[i*6],data[i*6+1],data[i*6+2],elevation[i*3]].join();
        const profile=new Uint8Array(elevation.buffer,elevation.byteLength,data.length/6);
        // A non-planar panel must use the same diagonal on both faces.
        // Check the actual GPU index stream, not just its end points.
        for(let i=0;i<triangles.length;i+=3){
          const tri=[triangles[i],triangles[i+1],triangles[i+2]];
          if(tri.some(v=>profile[v]<120))continue;
          const name=tri.map(key).sort().join('/');
          panels[path].set(name,(panels[path].get(name)||0)+1);
        }
      }
      if(path)assert.deepEqual(rim,fine,'submission path displaced a rim');
      else fine=rim;
      for(const [a,b] of rim){
        const x0=data[6*a],y0=data[6*a+1],x1=data[6*b],y1=data[6*b+1];
        if(kind===0){
          const down=cell.edge.length;
          for(const k of [a,b]){
            assert(data[(k-down)*6]===data[k*6]&&data[(k-down)*6+1]===data[k*6+1],
              'exposed pane shifted from ice socket');
          }
          const table=joins[path],key=[x0,y0,x1,y1].join();
          const reverse=table.get([x1,y1,x0,y0].join());
          if(reverse){
            assert.equal(reverse[0],elevation[3*b],'shared wall height differs');
            assert.equal(reverse[1],elevation[3*a],'shared wall height differs');
            pairs[path].add(reverse[2]+'-'+cell.id);
          }
          table.set(key,[elevation[3*a],elevation[3*b],cell.id]);
        }
        const steps=Math.max(8,Math.ceil(3*Math.hypot(x1-x0,y1-y0)/pitch));
        for(let i=0;i<steps;i++){
          const f=i/steps,x=x0+(x1-x0)*f,y=y0+(y1-y0)*f;
          const base=elevation[3*a]*(1-f)+elevation[3*b]*f;
          count++;
          if(kind>=2){
            const [u,v]=kind===2?model.secondShelf(x,y):model.firstShelf(x,y);
            const shelf=model.shelfSample(u,v);
            minShelf=Math.min(minShelf,shelf);
            assert(Math.abs(Math.hypot(u,v)-1)<.01&&shelf>.14&&model.glacierHeight(u,v)>0&&base<=0,
              'central dome off ice, kind '+kind);
          }else{
            const cover=sample(x,y,true),z=sample(x,y);
            minCoverage=Math.min(minCoverage,cover);
            clearance=Math.min(clearance,z-Math.max(base,cell.water));
            const where=()=>`cell ${cell.id}, kind ${kind}, path ${path}, (${x},${y})`;
            if(!(cover>.5&&z>cell.water&&z>=base))
              assert.fail(`${where()}: ice ${cover}, depth ${z-cell.water}, burial ${z-base}`);
            for(let level=0;level<grids.length;level++){
              // Compare in GPU precision. On a level sea, two independent
              // barycentric interpolations can differ by one double ULP.
              const height=Math.fround(grids[level](x,y)),foot=Math.fround(base);
              minMesh=Math.min(minMesh,height-foot);
              if(!(height>=foot))assert.fail(`${where()}: gap ${foot-height} at level ${level}`);
            }
          }
        }
      }
    }
  }
}
assert.deepEqual(counts,[37,43,1,1]);
assert.deepEqual([...rings],Hive.cells.map(cell=>cell.belts));
for(const set of pairs)assert.equal(set.size,90,'missing shared contacts');
for(const walls of panels){
  const counts=[...walls.values()];
  assert(counts.every(n=>n===1||n===2));
  assert.equal(counts.filter(n=>n===2).length,90*12*6,'unequal wall triangulation');
}
assert.deepEqual(panels[0],panels[1],'submission path displaced wall triangles');
console.log('OK — 82 dome rims, 90 shared divides,',count,'contact samples. Mesh levels',
  [...meshLevels].join('/'),'minimum mask',minCoverage.toFixed(4),'central shelf',minShelf.toFixed(4),
  'bed clearance',clearance.toFixed(6),'mesh clearance',minMesh.toFixed(6));
