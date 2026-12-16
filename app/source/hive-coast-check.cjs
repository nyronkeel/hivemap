'use strict';
// node source/hive-coast-check.cjs [path/to/basin.webp]
// Inspect the exported lossless DEM independently of the generator.
const assert=require('node:assert/strict');
const Hive=require('../hive.js');
const file=process.argv[2]||__dirname+'/../terrain/basin.webp';
const ppm=require('node:child_process').execFileSync('dwebp',['-quiet',file,'-ppm','-o','-'],{maxBuffer:16<<20});
const n=2048,header=Buffer.from('P6\n'+n+' '+n+'\n255\n');
assert(ppm.subarray(0,header.length).equals(header)&&ppm.length===header.length+3*n*n);
const bed=ppm.subarray(header.length),step=2*Hive.span/n;
const point=i=>(i+.5)*step-Hive.span,index=x=>Math.ceil((x+Hive.span)/step-.5);
const buffer=new Uint8Array(n*n);
let dry=0,wet=0,belts=0,blocked=0,bridges=0;
for(const {id,edge,bands,water} of Hive.cells.slice(1)){
  // Minimum radial ice width, minimum inlet and the sea-level transition.
  // Leave one small tolerance for projection and height quantization.
  const guard=.0125*1.16+.005+.027/6.4-.0001;
  for(const {rim} of bands){
    belts++;
    rim.forEach(([x,y],i)=>{
      const [a,b]=rim[(i+1)%rim.length],u=a-x,v=b-y;
      for(let j=index(Math.min(y,b)-guard);j<index(Math.max(y,b)+guard);j++)
        for(let k=index(Math.min(x,a)-guard);k<index(Math.max(x,a)+guard);k++){
          const dx=point(k)-x,dy=point(j)-y;
          const t=Math.max(0,Math.min(1,(dx*u+dy*v)/(u*u+v*v)));
          if((dx-t*u)**2+(dy-t*v)**2<guard*guard)buffer[j*n+k]=1;
        }
    });
  }
  const level=Math.round((water+.5)*16384);
  const land=p=>bed[p+2]===0&&bed.readUInt16BE(p)>level;
  let soil=0,sea=0;
  const ys=edge.map(p=>p[1]);
  for(let j=index(Math.min(...ys));j<index(Math.max(...ys));j++){
    const row=point(j),cuts=[];
    let [a,b]=edge.at(-1);
    for(const [x,y] of edge){
      if((y>row)!==(b>row))cuts.push(index(x+(a-x)*(row-y)/(b-y)));
      a=x;b=y;
    }
    cuts.sort((x,y)=>x-y);
    for(let i=0;i<cuts.length;i+=2)for(let k=cuts[i];k<cuts[i+1];k++){
      const q=j*n+k,p=q*3;
      if(bed[p+2]===0){
        if(land(p)){soil++;blocked+=buffer[q]}
        else sea++;
      }else if(bed[p+2]>=128){
        // Include narrow ice fingers with no glass rim. A solid strip
        // of ground on both immediate sides would sever the continent.
        if(land(p-3)&&land(p+3)||land(p-3*n)&&land(p+3*n))bridges++;
      }
    }
  }
  assert(soil>0&&sea>0,'missing exposed coast in cell '+id);
  dry+=soil;wet+=sea;
}
assert.equal(belts,43);
assert.equal(blocked,0,'land entered a glacial margin');
assert.equal(bridges,0,'land crossed a thin ice finger');
console.log('OK — 36 basins, 43 protected glacial margins, no crossings,',dry,'land and',wet,'sea samples');
