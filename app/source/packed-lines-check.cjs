'use strict';
// Compares every source vertex and tests all three transports without
// a network. A fresh clone includes the binary but no file:// helper.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict'),Carto=require('../projection.js');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const source=read('nations.js'),names=read('names.js'),arctic=read('arctic.js');
const binary=fs.readFileSync(path.join(root,'terrain/base/lines.bin'));
const buffer=()=>binary.buffer.slice(binary.byteOffset,binary.byteOffset+binary.byteLength);
const parse=Function(names+';return readCountryLines')();
const table=name=>source.split('const '+name+'=[\n')[1].split('\n];')[0].split(',\n');
function verify(){
  const countries=Function(read('terrain/base/places.js')+';return NATIONS')();
  assert.deepEqual(countries,table('NATIONS').map(s=>JSON.parse(s)));
  const pack=parse(buffer());
  const {ints,values,offset}=pack;
  let points=0,paths=0,maxError=0;
  for(const name of ['BORDERS','COASTS']){
    for(const row of table(name)){
      const line=JSON.parse(row),i=4+6*paths++;
      assert.equal(ints[i],points);assert.equal(ints[i+1],line.length);
      let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
      for(const [lon,lat] of line){
        const [u,v]=Carto.xy(lat,lon),p=offset+2*points++,x=values[p],y=values[p+1];
        assert.equal(Math.fround(u),x);assert.equal(Math.fround(v),y);
        maxError=Math.max(maxError,Math.hypot(x-u,y-v));
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
      }
      assert.equal(values[i+2],l);assert.equal(values[i+3],t);
      assert.equal(values[i+4],r);assert.equal(values[i+5],b);
    }
    assert.equal(paths,name==='BORDERS'?pack.borders:pack.count);
  }
  assert.equal(offset+points*2,ints.length);
  assert.throws(()=>parse(buffer().slice(0,-4)));
  const bad=buffer();new Uint32Array(bad)[4]=10000;assert.throws(()=>parse(bad));
  console.log('OK —',countries.length,'places,',paths,'paths,',points,'vertices, max error at 32k',
    (maxError*32768).toFixed(5),'px');
}
async function check(mode){
  const files=[];
  let uploads=0,strokes=0,created=0,now=100,failed=mode==='retry';
  class Path2D{
    constructor(){created++}
    moveTo(){this.n=1}
    lineTo(){this.n++}
  }
  const screen=()=>new Proxy({
    canvas:new EventTarget(),getTransform:()=>({a:1}),
    stroke(p){assert(p.n>=2);strokes++}
  },{get:(obj,k)=>obj[k]??(()=>{})});
  const env={
    AbortSignal,atob,Path2D,console:{warn(){}},location:{protocol:mode==='file'?'file:':'http:'},
    performance:{now:()=>now},dirty:false,document:{},navigator:{deviceMemory:8},
    innerWidth:1100,innerHeight:675,OUTER_RATIO:Carto.OUTER_RATIO,Hive:{span:4},gpu:false,
    layer:screen,createPyramid:()=>({draw(){},clear(){}}),
    fetch:async url=>{
      files.push(url);
      if(failed||mode==='blocked')return {ok:false};
      return {ok:true,arrayBuffer:async()=>buffer()};
    },
    atlasScript:async url=>{
      files.push(url);if(failed)throw Error('missing');
      assert.equal(url,'terrain/base/lines.js');
      const fixture="globalThis.atlasPackedLines='"+binary.toString('base64')+"';";
      const script=fs.existsSync(path.join(root,url))?read(url).trim():fixture;
      assert.equal(script,fixture,'stale lines.js, run node app/source/pack-borders.cjs');
      vm.runInContext(script,context);
    }
  };
  if(mode==='embedded')env.atlasAsset=key=>{files.push(key);return binary.toString('base64')};
  const context=vm.createContext(env);
  if(mode==='file')vm.runInContext('Uint8Array.fromBase64=undefined',context);
  const api=vm.runInContext(names+'\n'+arctic+'\n;({prepareCountryPaths,countryLines,drawCountries,createAtlas})',context);
  const atlas=api.createAtlas(()=>{}),renderer={setAtlas(){uploads++}};
  const [tx,ty]=Carto.xy(49,23);
  const view={x:550-4096*tx,y:337-4096*ty,r:4096,a:0,s:1,adjusted:true,flight:{tx,ty,scale:3}};
  const update=()=>atlas.update(view,true,{width:1100,height:675},renderer,false,null,true,true,false);
  const draw=()=>api.drawCountries(screen(),view,{borders:true,names:false},false);
  assert.equal(files.length,0);
  update();draw();assert.equal(uploads,1);assert.equal(strokes,0);
  const request=api.prepareCountryPaths();
  assert.equal(request,api.prepareCountryPaths());
  if(failed){
    assert.equal(await request,false);assert.equal(api.countryLines.version,0);
    assert.equal(await api.prepareCountryPaths(),false);assert.equal(files.length,2);
    failed=false;now+=5100;assert(await api.prepareCountryPaths());
  }else assert(await request);
  assert.equal(api.countryLines.version,1);assert.equal(env.dirty,true);
  assert.equal(env.atlasPackedLines,undefined);
  assert.equal(created,0);
  update();assert.equal(uploads,2);assert(strokes>0);
  const gpuStrokes=strokes;
  draw();assert(strokes>gpuStrokes);
  const after=strokes,count=created;
  // Different views (1792px WebGL mosaic and 1100×675 CSS overlay) share
  // the same cache. Even their union should omit most remote coastlines.
  assert(count>1&&count<parse(buffer()).count/2);
  update();draw();assert.equal(uploads,2);assert.equal(strokes,after);
  api.countryLines(screen(),view,1100,675);assert.equal(created,count);
  const bin='terrain/base/lines.bin',js='terrain/base/lines.js';
  assert.deepEqual(files,{file:[js],http:[bin],embedded:['lines'],blocked:[bin,js],retry:[bin,js,bin]}[mode]);
}
async function run(){
  verify();
  for(const mode of ['file','http','embedded','blocked','retry'])await check(mode);
  console.log('OK — file, HTTP, embedded, fallback, retry, stationary redraw, Path2D reuse');
}
run().catch(error=>{console.error(error);process.exitCode=1});
