'use strict';
// node app/source/world-relief-check.cjs [--sample]   (dwebp, pngtopnm)
// Decode each 10-degree tile once. Check the numerical field, not the
// colour atlas. This detects alignment errors, not errors in the surveys.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=__dirname+'/../',read=name=>fs.readFileSync(root+name+'.js','utf8');
const sample=process.argv.includes('--sample');
const Hive=require('../hive.js');
const near=(a,b,tol=1e-7)=>assert(Math.abs(a-b)<tol,`${a} != ${b}`);
const wrap=deg=>deg-360*Math.round(deg/360);
function pixels(key,w,h,channels=3){
  const webp=key.endsWith('.webp'),path=root+'terrain/'+key;
  const header=Buffer.from(`P${channels===3?6:5}\n${w} ${h}\n255\n`);
  const raw=execFileSync(webp?'dwebp':'pngtopnm',webp?[path,'-quiet','-ppm','-o','-']:[path],
    {maxBuffer:w*h*channels+1024,timeout:5000});
  assert.equal(raw.length,header.length+w*h*channels,key);
  assert(raw.subarray(0,header.length).equals(header),key);
  return raw.subarray(header.length);
}
const parents=new Map(),jobs=[],seen=new Set(),pending=[];
let now=0;
class Image {
  set src(id){
    this.id=id;this.naturalWidth=this.naturalHeight=600;
    pending.push(this);
  }
  removeAttribute(){}
}
const tiles=new Map();
const canvas={canvas:{},drawImage(img){this.key=img.id},getImageData(){
  assert(!seen.has(this.key),'duplicate tile '+this.key);
  seen.add(this.key);
  const bytes=pixels(this.key,600,600),data=new Uint8Array(4*600*600);
  tiles.set(this.key,bytes);
  for(let i=0,j=0;i<bytes.length;i+=3,j+=4)data[j]=bytes[i];
  return {data};
}};
// Feed local PNG pixels to the stream instead of scheduling network or
// vector jobs. Keep its actual addressing, gap filling and edge stitching.
const districts=read('cities').replace('  function pump(){',`  function pump(){
    for(const entry of dem.values())entry.pixels=parents.get(entry.key);
    stitch();return;`);
const api=Function('module','Hive','Image','parents','jobs','clock','canvas','fetch',
  [read('projection'),read('scene'),read('flight'),read('elevation'),districts].join('\n')+`
  let dirty=false;
  const ATLAS_TILES={base:''},location={protocol:'https:'};
  const performance={now:clock},requestIdleCallback=fn=>jobs.push(fn),cancelIdleCallback=()=>{};
  const requestAnimationFrame=()=>1,cancelAnimationFrame=()=>{};
  const gpu=true,o={terrain:100},tiled=()=>true,innerWidth=900,innerHeight=600;
  const polarRelief={sample:()=>0};
  layer=()=>canvas;
  heightChannel=async img=>img.bytes;
  let uploaded;
  dem=elevationPatch({setHeight(data){uploaded=data},setHeightBlend(){}},()=>{});
  return {Carto,CityGeo,dem,viewFrame,project,pickPoint,heightRadius,get packed(){return uploaded},
    cityStream,fillCityDemGaps,repairCityDem,
    async install(img){heightAt=await readElevation(img,{width:2,bytes:new Uint8Array(4)});return heightAt}};
`)(undefined,Hive,Image,parents,jobs,()=>now,canvas,()=>assert.fail('network disabled'));
const {Carto,CityGeo:geo,dem}=api;
let positions=0,probes=0,joins=0,children=0,heights=0;
function coordinates(){
  // Check all whole-degree cells including the antimeridian and both
  // ends of the district latitude range. At the pole only radius is unique.
  for(let lat=-90;lat<=90;lat+=sample?3:1){
    for(let lon=-180;lon<=180;lon+=sample?15:1){
      const [tx,ty]=Carto.xy(lat,lon),r=Math.hypot(tx,ty);
      near(api.heightRadius(tx,ty,r),Carto.radius(lat));
      const [a,b]=geo.fromDisk(tx,ty);
      near(a,lat);if(lat<90)near(wrap(b-lon),0);
      if(Math.abs(lat)<=84){
        const f=geo.frame({tx,ty,ex:tx,ey:ty,D:0});
        assert(f,`no district at ${lat}, ${lon}`);
        const [u,v]=geo.geo(f.left+f.ox,f.top+f.oy);
        near(u,lat);near(wrap(v-lon),0);
      }
      positions++;
    }
  }
  for(const lat of [-84.000001,84.000001]){
    const [tx,ty]=Carto.xy(lat,0);
    assert.equal(geo.frame({tx,ty,ex:tx,ey:ty,D:0}),undefined);
  }
  for(const lat of [-90,-75,-63.5,-62.2,-61.36,-61.35,0,81,90]){
    for(const lon of [-180,-176,-85,0,75,164,179.99999]){
      const [tx,ty]=Carto.xy(lat,lon);
      const v=api.viewFrame({tx,ty,zoom:30000,yaw:25},350,1,450,300,1,0);
      v.adjusted=true;
      const [x,y]=api.project(v,lat,lon);
      near(x,450);near(y,300);
      const hit=api.pickPoint(v,x,y);
      assert(hit,`no pick at ${lat}, ${lon}`);
      near(hit.lat,lat);if(lat<90)near(wrap(hit.lon-lon),0);
    }
  }
  const [tx,ty]=Carto.xy(-90,0);
  const outside=api.viewFrame({tx,ty:ty+1e-8,zoom:30000,yaw:25},350,1,450,300,1,0);
  outside.adjusted=true;
  assert.equal(api.pickPoint(outside,450,300),undefined);
}
function cityData(){
  const files=[...geo.seeds].filter(id=>id.startsWith('12/'));
  assert(files.length>=8);
  for(const key of sample?files.slice(0,1):files){
    const src=pixels('city/'+key+'.png',256,256),out=new Uint8Array(256*256*4);
    for(let i=0,j=0;i<src.length;i+=3,j+=4){
      const metres=src[i]*256+src[i+1]+src[i+2]/256-32768;
      if(metres< -11000||metres>9000)assert.fail('invalid elevation in '+key);
      out[j]=src[i];out[j+1]=src[i+1];out[j+2]=src[i+2];out[j+3]=255;
    }
    assert(api.fillCityDemGaps(out));api.repairCityDem(out);
    parents.set(key,new Uint32Array(out.buffer));
  }
  // Recover a void running across a whole tile, retaining valid sea level.
  const gap=new Uint8Array(256*256*4);
  assert(!api.fillCityDemGaps(gap));
  gap.set([128,0,0,255]);gap.set([128,100,0,255],4*254);
  assert(api.fillCityDemGaps(gap));
  near(gap[4*127+1],50);near(gap.at(-3),100);
}
let stitched;
const stream=api.cityStream(()=>{},()=>{},data=>{stitched=data});
const code=(i)=>stitched[i*4]*65536+stitched[i*4+1]*256+stitched[i*4+2];
function windowAt(x,y){
  stitched=null;
  stream.update({left:x-1,top:y-1,x:x+.5,y:y+.5,online:false});
  assert(stitched&&stream.demReady());
  return new Uint32Array(stitched.buffer);
}
function districtsCheck(){
  for(const [key,field] of parents){
    const [,u,v]=key.split('/').map(Number);
    for(let j=0;j<4;j++)for(let i=0;i<4;i++){
      const x=u*4+i,y=v*4+j,words=windowAt(x,y);
      // The centre block must retain every repaired parent pixel, even
      // when one or more adjoining districts use the world fallback.
      for(let b=0;b<64;b++){
        const src=(64*j+b)*256+64*i,dst=(64+b)*192+64;
        assert.deepEqual(words.subarray(dst,dst+64),field.subarray(src,src+64),key);
      }
      for(const t of stream.tiles.values()){
        const dx=t.x-x,dy=t.y-y;
        if(!t.relief||Math.abs(dx)+Math.abs(dy)!==1)continue;
        // Away from corners only one measured edge contributes.
        const k=96*193+(dx<0?-32:dx*31)+(dy<0?-32:dy*31)*192;
        const edge=t.edges.get(key),p=edge.bytes;
        near(code(k+dx+192*dy),p[128]*65536+p[129]*256+p[130]);
        joins++;
      }
      children++;
    }
  }
  assert(joins>0);
  stream.reset();
}
function regional(heightAt,lat,lon){
  tiles.clear();
  const x=(17+lon/10+36)%36,y=8-lat/10;
  const id=(a,b)=>'height/'+((x+a)%36)+'/'+(y+b)+'.webp';
  // The atlas uses its own ice shelf south of the last DEM strip. Decode
  // those source tiles for inventory, but never assert that they are shown.
  if(lat===-80){
    for(let i=0;i<4;i++){
      const key=id(i%2,i>>1);
      pixels(key,600,600);
      seen.add(key);
    }
    return;
  }
  // Request the last southern windows from inside the distorted band.
  const [tx,ty]=Carto.xy(lat===-60?-62:lat,lon);
  const view={adjusted:true,flight:{tx,ty,scale:100}};
  dem.update(view);
  assert.equal(pending.length,4,'missing window at '+lat+','+lon);
  for(const image of pending.splice(0))image.onload();
  while(jobs.length)jobs.shift()();
  for(let i=0;i<8;i++){now+=60;dem.update(view)}
  assert.equal(dem.reliefSource(),x+'/'+y);
  // Compare every available bilinear footprint in the actual upload with
  // its four source pixels. Include neighbours across the dateline.
  const rgba=api.packed;
  assert.equal(rgba.length,1200*1200*4);
  for(let j=0;j<1200;j++){
    const row=(j%600)*1800,left=tiles.get(id(0,+(j>=600))),right=tiles.get(id(1,+(j>=600)));
    const next=(j+1)%600*1800;
    const belowLeft=j===599?tiles.get(id(0,1)):left,belowRight=j===599?tiles.get(id(1,1)):right;
    for(let i=0,k=j*4800;i<1200;i++,k+=4){
      const col=i%600*3,east=(i+1)%600*3;
      if(rgba[k]!== (i<600?left:right)[row+col]||
        i<1199&&rgba[k+1]!== (i<599?left:right)[row+east]||
        j<1199&&(rgba[k+2]!== (i<600?belowLeft:belowRight)[next+col]||
          i<1199&&rgba[k+3]!== (i<599?belowLeft:belowRight)[next+east])){
        assert.fail('height mismatch in '+dem.reliefSource()+' at '+i+','+j);
      }
    }
  }
  heights+=1200*1200;
  function texel(i,j){
    const src=tiles.get(id(i>=600?1:0,j>=600?1:0));
    return src[3*((j%600)*600+i%600)];
  }
  // Independent bilinear interpolation from neighbouring file pixels.
  // Probe both sides and the centre of each seam and the four-way joint.
  for(const i of [172,599.25,599.5,599.75,982])for(const j of [198,599.25,599.5,599.75,913]){
    const a=lat+10-(j+.5)/60,b=wrap(lon-10+(i+.5)/60);
    const u=i|0,v=j|0,p=i-u,q=j-v;
    const z=(1-q)*((1-p)*texel(u,v)+p*texel(u+1,v))+q*((1-p)*texel(u,v+1)+p*texel(u+1,v+1));
    near(255*dem.sample(b,a,0,dem.reliefSource()),z);
    const r=Carto.radius(a);
    if(r>.062&&r<.827)near(255*heightAt(...Carto.xy(a,b),a,b,dem.reliefSource()),z);
    probes++;
  }
  if(lat===20&&lon===80){
    // A real high-relief strip on the Himalayan crest, from the map to
    // the 25 m scale used by the fallback at district level.
    const summit=heightAt(...Carto.xy(27.988,86.925),27.988,86.925,dem.reliefSource())*6375;
    assert(summit>5000&&summit<=6375,'missing Himalaya relief: '+summit);
    const [i,j]=geo.tile(27.988,86.925).map(Math.floor);
    const grid=windowAt(i,j);
    const first=grid.slice(0);
    const next=windowAt(i+1,j);
    for(let row=0;row<192;row++){
      const k=192*row;
      assert.deepEqual(first.subarray(k+64,k+192),next.subarray(k,k+128),'moved mountain grid');
    }
    assert(code(96*192+32)/256-32768>5000,'mountain flattened during handoff');
    stream.reset();
  }
}
(async()=>{
  coordinates();
  cityData();
  const img={width:2048,height:1024,bytes:pixels('base/elevation-gpu.png',2048,1024,1)};
  const heightAt=await api.install(img);
  for(const lat of [-61,0,27,80])near(heightAt(...Carto.xy(lat,-180)),heightAt(...Carto.xy(lat,180)));
  districtsCheck();
  for(let lat=80;lat>=-80;lat-=20)for(let lon=-180;lon<180;lon+=20){
    if(sample&&!(lat===20&&lon===80||lat===-60&&lon===-180))continue;
    regional(heightAt,lat,lon);
  }
  assert.equal(seen.size,sample?8:648);
  dem.dispose();
  console.log(`OK — ${positions} positions, ${seen.size} regional tiles, ${heights} packed heights, ${probes} elevation samples, ${parents.size} Terrarium parents, ${children} children, ${joins} fallback joins`);
})().catch(err=>{console.error(err);process.exitCode=1});
