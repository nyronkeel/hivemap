'use strict';
// Generate the central cell material in the same XY frame as the bed.
// Glacial headlands use the actual ice front, including its inlets.
// Interior island coastlines still come from the original vector chart.
// Run from any folder with node, djpeg, dwebp and cwebp installed.
const {execFileSync}=require('node:child_process'),fs=require('node:fs');
const Hive=require('../hive.js'),root=__dirname+'/..';
const N=2048,R=512,rgba=Buffer.alloc(N*N*4),M=1024;
function pixels(cmd,args,n){
  const rgb=execFileSync(cmd,args,{maxBuffer:24*1024*1024});
  const data=rgb.subarray(-n*n*3);
  if(data.length!==3*n*n||!rgb.toString('ascii',0,2).startsWith('P6'))throw Error(cmd);
  return data;
}
// Unprojected source for the chart center and named archipelagos.
const source=pixels('djpeg',[__dirname+'/inputs/overview.jpg'],1152);
const staged=process.argv.includes('--stage');
const bed=pixels('dwebp',[staged?'work/basin.webp':root+'/terrain/basin.webp','-quiet','-ppm','-o','-'],2048);
const stone=pixels('djpeg',[root+'/terrain/ledge.jpg'],1024);
// Reuse the Blue Marble land samples of rebuild-hive.sh, cropped on JPEG
// block boundaries. Only the baked result is shipped to the browser.
function samples(){
  function crop(x,y){
    const data=execFileSync('djpeg',['-crop','336x160+'+x+'+'+y,'-pnm',root+'/terrain/base/day.jpg']);
    if(!/^P6\s+336\s+160\s+255\s/.test(data.toString('ascii',0,20)))throw Error('Land sample');
    return data.subarray(-336*160*3);
  }
  return [crop(4160,368),crop(3024,512),crop(2672,928),crop(3776,752)];
}
const [forest,steppe,dunes,mountain]=samples();
function texel(x,y){
  const u=Math.abs(Math.floor(x)%670),v=Math.abs(Math.floor(y)%318);
  return 3*(Math.min(u,670-u)+336*Math.min(v,318-v));
}
const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),getImageData:true,
  putImageData(img){this.chart=img.data}};
Function('document',fs.readFileSync(root+'/realms.js','utf8')+';return realmsMask(1024)')({createElement:()=>({getContext:()=>ctx})});
const {chart}=ctx;
const sites=Hive.cells.slice(1,7).map(({x,y})=>{const d=Math.hypot(x,y);return [d/2,x/d,y/d]});
const sat=v=>Math.min(1,Math.max(0,v)),mix=(a,b,t)=>a+(b-a)*t;
function smooth(a,b,t){const x=sat((t-a)/(b-a));return x*x*(3-2*x)}
let random=225827;
const table=Float32Array.from({length:65536},()=>{
  random=(Math.imul(random,1664525)+1013904223)>>>0;return random/4294967296-.5;
});
function noise(x,y){
  const a=Math.floor(x),b=Math.floor(y),k=(a+256*b)&65535;
  const u=smooth(0,1,x-a),v=smooth(0,1,y-b);
  return mix(mix(table[k],table[(k+1)&65535],u),mix(table[(k+256)&65535],table[(k+257)&65535],u),v);
}
function ridges(x,y){
  return noise(x,y)+.51*noise(1.75*x+1.23*y,-1.23*x+1.75*y)+.27*noise(x*5+.4,y*5-2)+.16*noise(x*11,y*11);
}
function iceAt(x,y){
  const u=x*2048/(2*Hive.span)+1023.5,v=y*2048/(2*Hive.span)+1023.5;
  const i=Math.floor(u),j=Math.floor(v),t=u-i,k=(i+2048*j)*3+2;
  return mix(mix(bed[k],bed[k+3],t),mix(bed[k+6144],bed[k+6147],t),v-j)/255;
}
// Sample the *inner* ice front of the current bed. The physical distance
// between an island and this front varies substantially within each side.
// A negative reach leaves open sea right up to the glacier. A positive
// reach exposes only the narrow, irregular foot of the buried land.
const rays=2048,front=new Float32Array(rays),reach=new Float32Array(rays);
for(let i=0;i<rays;i++){
  const a=i*2*Math.PI/rays,u=Math.cos(a),v=Math.sin(a);
  let r=.98;
  while(r<1.66&&iceAt(r*u,r*v)<.5)r+=.003;
  if(r>=1.66)throw Error('Missing central ice front');
  let low=r-.003;
  for(let k=0;k<6;k++){
    const t=(low+r)*.5;
    if(iceAt(t*u,t*v)<.5)low=t;else r=t;
  }
  front[i]=r;
  const x=r*u,y=r*v;
  const head=.003+.197*ridges(2.16*x+.5,2.38*y)+.10*ridges(7*x,7*y)+.032*ridges(31*x,28*y);
  reach[i]=Math.max(-.075,Math.min(.113,head));
}
// Extend individual named archipelagos into the newly opened water.
// Triples are unprojected x, y and half width in thousandths. Each chain
// follows its own watershed, independently of the six wall junctions.
const islands=[
  // The northern straits beyond the Skycaverns and the Lemurian hook.
  [-178,-792,22,-166,-890,44,-217,-980,74,-135,-1076,14],
  [-156,-969,31,-106,-993,28,-62,-1066,13],
  [28,-1107,15,113,-1057,32,144,-1006,10],
  [404,-775,13,426,-827,26,526,-870,38,599,-835,9],
  [501,-844,15,540,-803,24,564,-778,9],
  // Long eastern peninsula with submerged passes to Terra Nova.
  [685,-394,18,742,-486,55,825,-516,94,911,-593,34,969,-569,9],
  [794,-498,55,860,-412,52,922,-405,28,974,-332,13],
  [890,-692,9,942,-679,38,1013,-601,11],
  [904,-223,9,932,-170,31,896,-87,9],
  [803,184,23,883,224,43,930,309,54,1029,352,12],
  [891,266,16,1018,238,23,1054,281,7],
  // Southern shoals keep a navigable deep channel beside the cyclone.
  [267,847,13,259,903,37,181,985,28,139,978,9],
  [-56,851,9,-96,926,27,-55,985,19,-64,1032,9],
  [-247,731,12,-306,804,46,-387,835,33,-420,901,10],
  // Scorched Wastes and a detached mountain chain west of Weldrhom.
  [-522,739,16,-645,778,95,-734,716,82,-782,633,19],
  [-648,788,42,-590,849,39,-494,886,10],
  [-771,325,21,-824,399,48,-949,436,33,-977,486,8],
  [-968,317,12,-924,293,25,-903,258,8],
  // Northern Asgard has a short broken coast across its western fjord.
  [-739,-382,18,-827,-408,37,-903,-488,32,-945,-469,9],
  [-517,-767,8,-452,-846,37,-366,-870,11]
];
const coast=new Float32Array(N*N).fill(-.12);
for(const path of islands){
  let a,b,w;
  for(let i=0;i<path.length;i+=3){
    const u=N/2+R*path[i]/1000,v=N/2+R*path[i+1]/1000,h=path[i+2]*R/1000;
    if(i){
      const pad=Math.ceil(Math.max(w,h)+.10*R),dx=u-a,dy=v-b,len2=dx*dx+dy*dy;
      const x0=Math.max(0,Math.floor(Math.min(a,u))-pad),x1=Math.min(N,Math.ceil(Math.max(a,u))+pad);
      const y0=Math.max(0,Math.floor(Math.min(b,v))-pad),y1=Math.min(N,Math.ceil(Math.max(b,v))+pad);
      for(let j=y0;j<y1;j++)for(let k=x0;k<x1;k++){
        const t=sat(((k-a)*dx+(j-b)*dy)/len2);
        const d=mix(w,h,t)-Math.sqrt((k-a-t*dx)**2+(j-b-t*dy)**2);
        coast[j*N+k]=Math.max(coast[j*N+k],d/R);
      }
    }
    a=u;b=v;w=h;
  }
}
for(let j=0;j<N;j++)for(let i=0;i<N;i++){
  const x=(i+.5-N/2)/R,y=(j+.5-N/2)/R,r=Math.sqrt(x*x+y*y),k=4*(i+N*j);
  if(r>1.82)continue;
  const t=(i-448+(j-448)*1152)*3;
  if(r<.732){rgba[k]=source[t];rgba[k+1]=source[t+1];rgba[k+2]=source[t+2];rgba[k+3]=255;continue}
  const [dx,dy]=Hive.offset(x,y);
  let edge=10;
  for(const [d,a,b] of sites)edge=Math.min(edge,d-(x+dx)*a-(y+dy)*b);
  if(edge<-.07)continue;
  const rough=stone[3*(Math.min(i,N-1-i)+Math.min(j,N-1-j)*1024)]/255-.45;
  const large=ridges(x*3.8+1,y*3.8-9),m=ridges(x*14+.7*large,y*14-3);
  const f=ridges(x*61+.3*m,y*61+.2*large),g=noise(x*365,y*365);
  const sea=noise(x*11-1,y*11)+.54*m+.36*f+.16*rough;
  const ice=iceAt(x,y);
  // Warp the watershed field before displacing the coastline. Smaller
  // features stay at a fixed size regardless of the local cell radius.
  const u=i+R*(.071*large+.027*f+.006*g);
  const v=j+R*(.058*ridges(6*y,7*x)+.024*m+.012*rough);
  const a=Math.floor(u),b=Math.floor(v),idx=a+b*N;
  const range=mix(mix(coast[idx],coast[idx+1],u-a),
                  mix(coast[idx+N],coast[idx+N+1],u-a),v-b);
  const shoreNoise=.045*m+.023*f+.012*rough+.007*g;
  const azimuth=Math.atan2(y,x)*(rays/(2*Math.PI)),bin=Math.floor(azimuth);
  const p=bin&(rays-1),q=(bin+1)&(rays-1),fraction=azimuth-bin;
  const distance=mix(front[p],front[q],fraction)-r;
  const lip=mix(reach[p],reach[q],fraction);
  const spur=lip-distance+.36*shoreNoise;
  const archipelago=Math.min(range+shoreNoise,distance-.055-Math.max(0,lip));
  // Keep the deep strait between Mu and Glaria open. This also leaves
  // room for the moving outer storm without clipping any named island.
  const sound=Math.sqrt((x-.61)**2+(y-.72)**2)-.213+.35*shoreNoise+.054*large;
  const d=Math.min(Math.max(archipelago,spur),sound);
  const rock=smooth(-.004,.003,d);
  const shelf=smooth(-.054,0,d)*(1-rock);
  const near=smooth(-.018,0,d)*(1-rock);
  // A gradient across each ridge produces lit and shaded mountainsides.
  // The sample coordinates use different rotations to break repetition.
  const ridge=1-Math.abs(ridges(22*x+large,23*y+m*.24)*1.8);
  const lee=1-Math.abs(ridges(22*x+large+.064,23*y+m*.24+.05)*1.8);
  const slope=Math.max(-.43,Math.min(.43,1.9*(lee-ridge)+
    (coast[idx+3+2*N]-coast[idx-3-2*N])*12));
  const upland=smooth(.002,.086,d);
  const peak=smooth(.18,.95,.25*m+.71*ridge+.36*upland+.18*f)*upland;
  const dry=sat(.24+.78*smooth(.25,1.04,-x*.8+y*.78)+.43*large+.30*m+.09*f);
  const basalt=texel(331*x-96*y+8*m,331*y+96*x+9*large);
  const trees=texel(262*x+172*y+8*m,262*y-172*x+9*large);
  const farms=texel(324*x+84*y+13*large,324*y-84*x-8*m);
  const sand=texel(143*x-221*y-12*m,143*y+221*x+6*large);
  const elevation=peak+.14*f+.16*rough-.26*dry-.16*y;
  const snowLine=smooth(.73,1.01,elevation);
  const frost=Math.max(smooth(.03,.93,ice+.20*f+.12*rough),rock*snowLine);
  const islandIndex=(i-512+M*(j-512))*4;
  let preserve=1-smooth(.732,.814,r);
  if(r<.974){
    let a=0;
    for(const delta of [0,-4,4,-M*4,M*4,-M*8,M*8,8,-8])
      a=Math.max(a,chart[islandIndex+delta+3]);
    preserve=Math.max(preserve,a/255);
  }
  const shade=Math.max(.56,Math.min(1.48,1+.33*rough+.16*m+.20*f+.12*g+slope*upland));
  for(let c=0;c<3;c++){
    const ocean=[5,37,77][c]+sea*[5,19,29][c]+shelf*[6,39,48][c]+near*[16,41,31][c];
    const temperate=mix(1.1*forest[trees+c]+[10,27,15][c],
       steppe[farms+c]+[20,23,11][c],smooth(.10,.56,dry));
    const plain=mix(temperate,dunes[sand+c],smooth(.46,.93,dry));
    const crag=.87*mountain[basalt+c]+[24,19,15][c];
    const mineral=mix(plain,crag,peak)*shade;
    const foothill=mix(mineral,[196,179,128][c],.55*(1-smooth(.0,.017,d)));
    const snow=[189,214,228][c]*(.91+.42*rough+.18*m+.14*f+.12*g+slope*peak*.56);
    let value=mix(mix(ocean,foothill,rock),snow,frost);
    if(preserve>0)value=mix(value,source[t+c],preserve);
    rgba[k+c]=Math.max(0,Math.min(255,Math.round(value)));
  }
  rgba[k+3]=Math.round(255*smooth(-.069,.003,edge));
}
const header=Buffer.from('P7\nWIDTH 2048\nHEIGHT 2048\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n');
execFileSync('cwebp',['-quiet','-q','95','-m','4','-o',staged?'work/bays.webp':root+'/terrain/base/bays.webp','--','-'],{input:Buffer.concat([header,rgba])});

// The raw bed and the close-up chart are in different coordinate frames.
// Register once at full resolution so every smaller level, remote colony
// and exported plate inherits exactly the same islands and tidal channels.
if(staged){
  const size=8192,unit=2*Hive.span/size,n=Math.ceil(1.82/unit);
  const row=Buffer.alloc(6*n);
  const file=fs.openSync('work/hive8192.rgb','r+');
  try{
    if(fs.fstatSync(file).size!==3*size*size)throw Error('Missing full hive plate');
    for(let j=-n;j<n;j++){
      const pos=3*((j+size/2)*size+size/2-n),y=(j+.5)*unit;
      if(fs.readSync(file,row,0,row.length,pos)!==row.length)throw Error('Incomplete hive row');
      for(let i=-n;i<n;i++){
        const x=(i+.5)*unit,r=Math.hypot(x,y);
        if(r>=1.82)continue;
        const scale=Hive.chartRadius(x,y,r,true)/r;
        const u=N/2-.5+x*R*scale,v=N/2-.5+y*R*scale;
        const a=Math.floor(u),b=Math.floor(v),idx=4*(a+b*N);
        const w=rgba[idx+3]/255*(1-smooth(.14,.96,iceAt(x,y)));
        if(!w)continue;
        for(let c=0;c<3;c++){
          const k=idx+c,p=3*(i+n)+c;
          const col=mix(mix(rgba[k],rgba[k+4],u-a),
            mix(rgba[k+4*N],rgba[k+4*N+4],u-a),v-b);
          row[p]=Math.round(mix(row[p],col,w));
        }
      }
      if(fs.writeSync(file,row,0,row.length,pos)!==row.length)throw Error('Short write');
    }
  }finally{fs.closeSync(file)}
}
