'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const Hive=require('../hive.js');
const read=f=>fs.readFileSync(__dirname+'/../'+f,'utf8');
const {S,cellLightField,cellLightVisibility,shellHeights,shellMesh}=Function('Hive',
  ['scene','flight','catalog','starlight','shells','cell-lights'].map(f=>read(f+'.js')).join('\n')+
  '\nreturn {S:Starlight,cellLightField,cellLightVisibility,shellHeights,shellMesh}')(Hive);
const frame=Function(read('observer-math.js')+';return ObserverMath.frame(50,14,Date.UTC(2026,11,21),false)')();
for(const p of S.points){
  assert.equal(S.byHip.get(p.hip),p);
  const {east,north,up,az,alt}=frame.at(p),a=az*Math.PI/180,h=alt*Math.PI/180;
  assert(Math.abs(east*Math.cos(a)-north*Math.sin(a))<1e-12);
  assert(Math.abs(up*Math.cos(h)-(east*Math.sin(a)+north*Math.cos(a))*Math.sin(h))<1e-12);
  assert(p.phase>=0&&p.phase<1);
}
for(const f of ['app.js','index.html','style.css','ocean.js','telescope.js','cell-lights.js'])
  assert.doesNotMatch(read(f),/lampTip|pickLamp|hoverLamp|lampHits|Telescope\.approach|fromWater/);
assert.doesNotMatch(read('ocean.js'),/Starlight|lampBuffer|plasmaLight|cellLightField/);
assert.doesNotMatch(read('cell-lights.js'),/StarCatalog|Starlight|o\.ocean|o\.waterLevel/);
assert.match(read('app.js'),/if\(pickWorld\(x,y\)\)return/);
assert.match(read('app.js'),/Telescope\.open\(/);
const opts={outer:true,stars:100,shellHeight:100,domeKm:16000,radius:100};
const view={zoom:1,s:.8,flight:{z:0,D:4,ratio:123/448}};
assert.equal(cellLightVisibility(view,opts),1);
assert.equal(cellLightVisibility(view,{...opts,ocean:false}),1);
assert.equal(cellLightVisibility(view,{...opts,stars:0}),0);
assert.equal(cellLightVisibility({...view,zoom:.067},opts),0);
const first=cellLightField(opts),seeds=first.data;
assert.equal(cellLightField({...opts,ocean:false,waterLevel:70,waveTime:77}),first);
const depths=new Set(),hues=new Set();
for(let i=0;i<seeds.length;i+=8){
  depths.add(Math.floor(seeds[i+2]*24));
  hues.add(seeds.slice(i+4,i+7).join());
}
assert(depths.size>18&&hues.size>=6);

// Trace vertical rays through the indexed triangles. Use the actual LOD
// chords and the real inner ring contours instead of an ideal sphere.
const outer=shellMesh([Hive.cells[0]]),inner=shellMesh([Hive.cells[0]],true);
function vertical(mesh,batch,coarse,scale){
  const {indices,data,elevation}=mesh;
  const start=batch.offset/indices.BYTES_PER_ELEMENT;
  const tri=coarse?batch.coarse:indices.subarray(start,start+batch.count);
  const hits=[];
  for(let k=0;k<seeds.length;k+=8){
    const x=seeds[k]/scale,y=seeds[k+1]/scale;
    let hit;
    for(let i=0;i<tri.length;i+=3){
      const a=6*tri[i],b=6*tri[i+1],c=6*tri[i+2];
      const px=x-data[a],py=y-data[a+1];
      const bx=data[b]-data[a],by=data[b+1]-data[a+1];
      const cx=data[c]-data[a],cy=data[c+1]-data[a+1],d=bx*cy-cx*by;
      if(Math.abs(d)<1e-10)continue;
      const u=(px*cy-py*cx)/d,v=(py*bx-px*by)/d;
      if(u<0||v<0||u+v>1)continue;
      hit=[(1-u-v)*data[a+2]+u*data[b+2]+v*data[c+2],
        (1-u-v)*elevation[a/2]+u*elevation[b/2]+v*elevation[c/2]];
      break;
    }
    if(!batch.kind)assert(hit,'light escaped its own cell');
    hits.push(hit??[0,0]);
  }
  return (key,h)=>hits[key][0]*h+hits[key][1];
}
let minGap=Infinity,checked=0;
for(const coarse of [false,true]){
  const ceiling=vertical(outer,outer.batches[0],coarse,1);
  const large=vertical(inner,inner.batches[0],coarse,1);
  const small=vertical(inner,inner.batches[1],coarse,1.55);
  for(const shellHeight of [25,35,50,100,160])for(const domeKm of [12000,16000,20000]){
    const o={...opts,shellHeight,domeKm};
    const h=shellHeights(o),{data}=cellLightField(o);
    for(let k=0;k<data.length;k+=8){
      assert.equal(data[k],seeds[k]);assert.equal(data[k+1],seeds[k+1]);
      const j=k/8,below=Math.max(large(j,h[2]),small(j,h[3])),above=ceiling(j,h[0]);
      const gap=Math.min(data[k+2]-below,above-data[k+2]);
      assert(gap>.018,'light touching glass '+[j,gap,coarse,shellHeight,domeKm]);
      minGap=Math.min(minGap,gap);checked++;
    }
  }
}
assert.deepEqual(cellLightField(opts).data,seeds);
console.log('OK —',first.count,'independent air lights,',checked,'glass clearances, minimum',minGap.toFixed(5));
