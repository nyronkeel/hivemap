// Rasterize the procedural coastlines off-line.
// R: ridge elevation, G: coverage, B: distance to the coast.
const fs=require('node:fs');
const N=4096, pixels=Buffer.alloc(N*N*3);
const ctx={
 createImageData(w,h){return {width:w,height:h,data:new Uint8ClampedArray(w*h*4)}},
 putImageData({width:w,height:h,data:d},X,Y){
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const j=(y*w+x)*4,k=((Y+y)*N+X+x)*3;
   if(X+x>=0&&X+x<N&&Y+y>=0&&Y+y<N&&d[j+3]&&d[j+3]>pixels[k+1]){
    pixels[k]=d[j];pixels[k+1]=d[j+3];
   }
  }
 }
};
const document={createElement:()=>({getContext:()=>ctx})};
const code=fs.readFileSync(__dirname+'/../realms.js','utf8');
const run=new Function('document','N',code+';return realmsMask(N)');
run(document,N);
for(let i=0;i<N*N;i++)pixels[i*3+2]=pixels[i*3+1]?0:255;
for(let y=1;y<N;y++)for(let x=1;x<N-1;x++){
 let k=3*(y*N+x)+2;
 pixels[k]=Math.min(pixels[k],pixels[k-3]+3,pixels[k-3*N]+3,pixels[k-3*N-3]+4,pixels[k-3*N+3]+4)
}
for(let y=N-2;y>=0;y--)for(let x=N-2;x>=1;x--){
 let k=3*(y*N+x)+2;
 pixels[k]=Math.min(pixels[k],pixels[k+3]+3,pixels[k+3*N]+3,pixels[k+3*N+3]+4,pixels[k+3*N-3]+4)
}
fs.writeFileSync('work/coast.rgb',pixels);
