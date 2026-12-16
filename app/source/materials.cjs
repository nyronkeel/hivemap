'use strict';
// Compile a scalar response atlas, not a second set of map colours. Area,
// albedo and elevation are always given by the chart at the camera location.
// Usage: node source/materials.cjs [directory of numbered source scenes].
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync:run}=require('node:child_process');
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-materials-'));
const base='https://assets.science.nasa.gov/content/dam/science/esd/eo/images/';
const records=[
 ['147000/147400/romania_oli_2020099',3710,4580,1260], // field boundaries
 ['77000/77714/rubalkhali_l7_2003032',1900,1280,1930], // dune crests
 ['2000/2780/bahamas_etm',138,38,443],                // tidal channels
 ['147000/147840/nanpala_oli_2020287',246,124,703],   // mountain faces
 ['80000/80088/ISS033-E-022378',324,87,752],          // vegetated folds
 ['7000/7230/internalwaves_ast_2000186',2040,2050,1140],
 ['iotd/2026/digging-back-in-time-in-the-uae/fayapaleo_oli_20251023',3030,1255,942],
 ['43000/43391/himalaya_ali_2009359',1116,576,1536]  // glacier moraines
];
const atlas=Buffer.alloc(2048*1024);
process.env.VIPS_CONCURRENCY='1';
function compile([record,left,top,width],i){
 const src=process.argv[2]?path.join(process.argv[2],i+'.jpg'):scratch+'/in.jpg';
 const url=base+(record.startsWith('iotd')?'':'imagerecords/')+record+'_lrg.jpg';
 if(!process.argv[2])run('curl',['-fsSL','--max-filesize','30000000','--max-time','60',url,'-o',src]);
 const tmp=scratch+'/area.v',raw=scratch+'/area.raw';
 run('vips',['crop',src,tmp,left,top,width,width]);
 run('vips',['resize',tmp,raw,576/width]);
 const rgb=fs.readFileSync(raw),stride=rgb.length/(576*576);
 if(stride!==3)throw Error('RGB input expected: '+src);
 const N=576,M=N+1,h=new Float32Array(N*N),sum=new Float64Array(M*M),sq=new Float64Array(M*M);
 for(let y=0;y<N;y++)for(let x=0;x<N;x++){
   const k=y*N+x,p=(y+1)*M+x+1;
   const v=h[k]=.26*rgb[k*3]+.61*rgb[3*k+1]+.13*rgb[3*k+2];
   sum[p]=v+sum[p-1]+sum[p-M]-sum[p-M-1];
   sq[p]=v*v+sq[p-1]+sq[p-M]-sq[p-M-1];
 }
 function mean(buf,x,y,d){
   const a=Math.max(0,x-d),b=Math.max(0,y-d),c=Math.min(N,x+d+1),f=Math.min(N,y+d+1);
   return (buf[f*M+c]-buf[b*M+c]-buf[f*M+a]+buf[b*M+a])/((f-b)*(c-a));
 }
 function residual(x,y){
   const v=h[y*N+x],mu=mean(sum,x,y,24),var0=mean(sq,x,y,24)-mu*mu;
   return (v-.66*mu-.34*mean(sum,x,y,4))/Math.sqrt(var0+4);
 }
 function fade(t){return t>=64?1:.5-.5*Math.cos(t*Math.PI/64)}
 let variance=0;
 for(let y=0;y<512;y++)for(let x=0;x<512;x++){
   const w=fade(x),q=fade(y);
   const row=j=>residual(x,j)*w+(w<1?residual(x+512,j)*(1-w):0);
   const v=row(y)*q+(q<1?row(y+512)*(1-q):0);
   variance+=v*v;
   atlas[(y+(i>>2)*512)*2048+x+(i%4)*512]=Math.round(128+118*Math.tanh(v*.5));
 }
 // Periodic reconstruction across the texel centres at the sampler's
 // half-texel clamp. Equal endpoints keep a channel or cliff that crosses
 // the boundary from breaking into two stripes after JPEG quantisation.
 const start=(i>>2)*512*2048+(i%4)*512;
 for(const axis of [1,2048])for(let row=0;row<512;row++)for(let d=0;d<4;d++){
   const left=start+row*(2048/axis)+d*axis,right=left+(511-2*d)*axis;
   const correction=Math.round(.5*(atlas[right]-atlas[left])*(1-d*.25)**2);
   atlas[left]+=correction;atlas[right]-=correction;
 }
 if(variance/512**2<.04)throw Error('Missing variation in '+record);
 console.log(record,Math.sqrt(variance)/512);
}
try{
 records.forEach(compile);
 const pixels=Buffer.concat([Buffer.from('P5\n2048 1024\n255\n'),atlas]);
 const jpeg=run('cjpeg',['-quality','94','-optimize'],{input:pixels,maxBuffer:4<<20});
 fs.writeFileSync(path.join(__dirname,'../terrain/base/materials.jpg'),jpeg);
}finally{fs.rmSync(scratch,{force:true,recursive:true})}
