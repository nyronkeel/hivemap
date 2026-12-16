'use strict';
// node source/ground.cjs [folder with <asset>_{diff,ao,nor_gl,disp}.jpg]
// Repack CC0 scans for the two progressively loaded GPU textures. The
// source rasters stay on the build machine, never on a runtime CDN.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync:run}=require('node:child_process');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-ground-'));
const output=path.resolve(__dirname,'../terrain/base');
const source='https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k';
const scans=[
  // RGB balance and contrast for albedo with baked contact shadows.
  ['leafy_grass',     [.68,.99,.69],1.22],
  ['aerial_rocks_01',[.96,.97,1.10],1.09],
  ['sand_01',        [1.19,1.05,.89],1.22],
  ['snow_02',        [1.22,1.29,1.36],1.26]
];
const N=1024,area=N*N,diffuse=Buffer.alloc(12*area),shape=Buffer.alloc(12*area);
process.env.VIPS_CONCURRENCY='1';
function read(id,member,channels){
  const file=process.argv[2]?path.join(process.argv[2],id+'_'+member+'.jpg'):temp+'/input.jpg';
  if(!process.argv[2])run('curl',['-fsSL','--max-time','30','--max-filesize','6000000',
    source+'/'+id+'/'+id+'_'+member+'_1k.jpg','-o',file]);
  run('vips',['copy',file,temp+'/input.raw']);
  const bytes=fs.readFileSync(temp+'/input.raw');
  if(bytes.length!==area*channels)throw Error('Unexpected image format '+file);
  return bytes;
}
function mean(bytes,stride=1,channel=0){
  let sum=0;
  for(let i=channel;i<bytes.length;i+=stride)sum+=bytes[i];
  return sum/area;
}
const byte=x=>Math.round(Math.max(0,Math.min(255,x)));
function tile([id,tint,contrast],slot){
  const rgb=read(id,'diff',3),ao=read(id,'ao',1),normal=read(id,'nor_gl',3),height=read(id,'disp',1);
  const pivot=[0,1,2].map(c=>mean(rgb,3,c));
  // Some scans contain biased mean normals. Recenter to avoid directional
  // tint at distant mip levels. +G points toward the top of the image.
  const mx=mean(normal,3,0),my=mean(normal,3,1),mh=mean(height),ma=mean(ao);
  const std=Math.sqrt(height.reduce((s,h)=>s+(h-mh)**2,0)/area);
  for(let i=0;i<area;i++){
    const x=i%N+(slot%2)*N,y=Math.floor(i/N)+Math.floor(slot/2)*N;
    const k=3*(x+2*N*y),j=i*3;
    const contact=Math.max(.35,Math.min(1.13,1+.88*(ao[i]-ma)/255));
    for(let c=0;c<3;c++){
      const shade=pivot[c]+(rgb[j+c]-pivot[c])*contrast;
      diffuse[k+c]=byte(shade*tint[c]*contact);
    }
    shape[k]=byte(127.5+normal[j]-mx);
    shape[k+1]=byte(127.5+normal[j+1]-my);
    shape[k+2]=byte(127.5+36*(height[i]-mh)/std);
  }
}
function save(bytes,name,q){
  const file=temp+'/packed.ppm';
  fs.writeFileSync(file,'P6\n'+(2*N)+' '+(2*N)+'\n255\n');
  fs.appendFileSync(file,bytes);
  run('cwebp',['-quiet','-q',q,'-sharp_yuv','-m','4',file,'-o',path.join(output,name+'.webp')]);
}
try{
  scans.forEach(tile);
  save(diffuse,'ground',89);
  save(shape,'ground-shape',94);
}finally{
  fs.rmSync(temp,{recursive:true,force:true});
}
