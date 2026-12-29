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
function verifyPaths({ints,values,offset,count}){
  class Path{
    moveTo(x,y){this.xy=[x,y]}
    lineTo(x,y){this.xy.push(x,y)}
  }
  const simplify=Function('Path2D',names+';return borderPath')(Path);
  // Measure distance to the finite segment. A path that turns back along
  // the same line cannot be tested with distance to the infinite line.
  const loop=[0,0,1,0,2,0,3,0,2,0,1,0,0,0];
  assert.deepEqual(simplify(loop,0,12,.1).xy,[0,0,3,0,0,0]);
  assert.deepEqual(simplify(loop,0,12,0).xy,loop);
  assert(simplify(loop,0,12,4).xy.length>=6);
  for(const scale of [1024,4096,32768]){
    let kept=0;
    for(let k=0;k<count;k++){
      const i=4+6*k,start=offset+2*ints[i],last=start+2*ints[i+1]-2;
      const line=simplify(values,start,last,.25/scale).xy;
      kept+=line.length/2;
      let j=0;
      for(let p=start;p<=last;p+=2){
        const x=line[j],y=line[j+1],dx=values[p]-x,dy=values[p+1]-y;
        const u=line[j+2]-x,v=line[j+3]-y;
        if(dx===u&&dy===v&&j+4<line.length){j+=2;continue}
        const t=Math.max(0,Math.min(1,(dx*u+dy*v)/(u*u+v*v)||0));
        assert(Math.hypot(dx-u*t,dy-v*t)*scale<=.250001,'border deviation at '+[scale,k,p]);
      }
      assert.equal(j,line.length-4);
    }
    console.log('OK —',scale,'px radius,',kept,'vertices within 0.25 px');
  }
}
function verify(){
  const countries=Function(read('terrain/base/places.js')+';return NATIONS')();
  assert.deepEqual(countries,table('NATIONS').map(s=>JSON.parse(s)));
  const pack=parse(buffer());
  verifyPaths(pack);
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
  const files=[],timers=new Set();
  let uploads=0,strokes=0,created=0,now=100,failed=mode==='retry';
  class Path2D{
    constructor(){created++}
    moveTo(){this.n=1}
    lineTo(){this.n++}
  }
  let arrived,stamps=0,islands=0;
  const screen=(width,height)=>new Proxy({
    canvas:Object.assign(new EventTarget(),{width,height}),getTransform:()=>({a:1}),
    drawImage(){stamps++},
    stroke(p){assert(p.n>=2);strokes++}
  },{get:(obj,k)=>obj[k]??(()=>{})});
  const env={
    AbortController,atob,Path2D,console:{warn(){}},location:{protocol:mode==='file'?'file:':'http:'},
    setTimeout(cancel,ms){const id={cancel,ms};timers.add(id);return id},
    clearTimeout(id){timers.delete(id)},
    performance:{now:()=>now},dirty:false,document:{},navigator:{deviceMemory:8},
    innerWidth:1100,innerHeight:675,OUTER_RATIO:Carto.OUTER_RATIO,Hive:{span:4},gpu:false,
    layer:screen,createPyramid:fn=>{arrived??=fn;return {draw(){},clear(){}}},
    paintRareIslands(){islands++},
    fetch:async (url,{signal})=>{
      files.push(url);
      if(failed||mode==='blocked')return {ok:false};
      if(mode==='timeout'||mode==='slow')return {ok:true,arrayBuffer:async()=>{
        for(const {cancel,ms} of timers)if(ms<12000||mode==='timeout')cancel();
        signal.throwIfAborted();
        return buffer();
      }};
      if(mode==='late'&&files.length===1)throw new DOMException('late','TimeoutError');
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
  const api=vm.runInContext(names+'\n'+arctic+'\n;({prepareCountryPaths,prefetchCountryPaths,countryLines,drawCountries,createAtlas})',context);
  const atlas=api.createAtlas(()=>{}),renderer={setAtlas(){uploads++}};
  const [tx,ty]=Carto.xy(49,23);
  const view={x:550-4096*tx,y:337-4096*ty,r:4096,a:0,s:1,adjusted:true,flight:{tx,ty,scale:3}};
  const update=()=>atlas.update(view,true,{width:1100,height:675},renderer,false,null,true,true,false);
  const draw=()=>api.drawCountries(screen(),view,{borders:true,names:false},false);
  assert.equal(files.length,0);
  if(mode==='slow'){
    const street={...view,flight:{tx,ty,scale:30000}};
    api.prefetchCountryPaths(street,street);
    api.prefetchCountryPaths(view,{...view,r:500});
    api.prefetchCountryPaths(view,{...street,flight:{...street.flight,tx:4}});
    assert.equal(files.length,0,'skip local pans, distant overviews and neighboring cells');
    api.prefetchCountryPaths(view,street);
    api.prefetchCountryPaths(view,street);
    assert.equal(files.length,1,'one early request before crossing the border band');
  }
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
  const bin='terrain/base/lines.bin',js='terrain/base/lines.js';
  const expected={file:[js],http:[bin],embedded:['lines'],blocked:[bin,js],retry:[bin,js,bin],
    slow:[bin],late:[bin,bin],timeout:[bin,bin,js]}[mode];
  assert.deepEqual(files,expected);
  assert.equal(timers.size,0,'no deadline survives a completed request');
  // The timeout cases share the HTTP and sidecar rendering paths below.
  if(['slow','late','timeout'].includes(mode))return;
  update();assert.equal(uploads,2);assert(strokes>0);
  const gpuStrokes=strokes;
  draw();assert(strokes>gpuStrokes);
  const after=strokes,count=created;
  // Different views (1792px WebGL mosaic and 1100×675 CSS overlay) share
  // the same cache. Even their union should omit most remote coastlines.
  assert(count>1&&count<parse(buffer()).count/2);
  update();draw();assert.equal(uploads,2);assert.equal(strokes,after);
  api.countryLines(screen(),view,1100,675);assert.equal(created,count);
  const all=strokes;
  api.countryLines(screen(),view,1100,675,{x:0,y:0,w:4,h:4});
  assert(strokes-all<all-after,'a narrow tile patch must not redraw distant paths');
  const dense=screen();
  dense.getTransform=()=>({a:2,d:2});
  api.countryLines(dense,view,1100,675);
  assert(created>count,'high-DPI overlay needs a finer path');
  const resume=tx=>atlas.update({...view,flight:{tx,ty,scale:3}},true,
    {width:540,height:330},renderer,false,null,true,true,false,true);
  resume(tx+.001);resume(tx-.001);update();
  assert.equal(uploads,2,'a small drag and release should keep the settled texture');
  const pan=(x,r=4096,moving=true)=>atlas.update({...view,r,flight:{tx:x/4096,ty:0,scale:3}},
    true,{width:1100,height:675},renderer,false,null,true,true,false,moving);
  pan(831);
  const initial=uploads;
  for(const x of [833,831,833])pan(x);
  assert.equal(uploads,initial,'jitter at a pan boundary must reuse the window');
  pan(1131);assert.equal(uploads,initial+1,'follow a large pan');
  pan(1131,5800);assert.equal(uploads,initial+1,'keep the motion zoom level across a small reversal');
  pan(1131,5800,false);assert.equal(uploads,initial+2,'restore the stationary grid');
  pan(1131,5800,false);assert.equal(uploads,initial+2);
  const pole=(r,moving=true,borders=true)=>atlas.update({...view,r,flight:{tx:0,ty:0,scale:1.6}},
    true,{width:540,height:330},renderer,false,null,borders,true,false,moving);
  pole(1213,false);
  const settled=uploads;
  for(const r of [1150,1059,950,1062,1213,1042])pole(r);
  assert.equal(uploads,settled,'pinch reversal should reuse the map with its existing borders');
  pole(1042,true,false);
  assert.equal(uploads,settled+1,'an explicit border toggle is immediate');
  pole(1213);pole(1042);
  const held=uploads;
  pole(1042,false);
  assert.equal(uploads,held+1,'release restores the exact stationary border threshold');
  pole(1213);
  const detailed=uploads;
  pole(830);
  assert.equal(uploads,detailed+1,'a wide zoom-out must retire cached borders');
  // The atlas is quantized in map space. Neither a camera turn nor an
  // arriving tile changes the source coordinates of its transparent ink.
  function flight(angle,borders=true,extra=true){
    atlas.update({...view,a:angle,r:1850},true,{width:540,height:330},renderer,extra,null,borders,true,false,true);
  }
  flight(0);
  const painted=strokes,blits=stamps;
  assert.equal(islands,1);
  arrived({id:'2/2/2',z:2,x:2,y:2});
  flight(.3);
  assert.equal(stamps,blits+1);
  assert.equal(strokes,painted);
  assert.equal(islands,1);
  flight(.3,false);
  assert.equal(islands,2,'remove country paths without losing islands');
  flight(.3,true,false);
  assert(strokes>painted,'restore paths without stale islands');
  assert.equal(islands,2);
  flight(.3);
  assert.equal(islands,3);
  atlas.clear();flight(.3);
  assert.equal(islands,4,'a cleared atlas has no stale ink');
  assert.deepEqual(files,expected,'redraws reuse the decoded data');
}
async function run(){
  const ink=Function('innerHeight','ease01',names+';return urbanInk')(800,t=>Math.max(0,Math.min(1,t)));
  const stops=[],ctx={createLinearGradient:()=>({addColorStop:(i,s)=>stops.push(+s.split(',').pop().slice(0,-1))})};
  const v={s:.5,c:Math.sqrt(.75),r:800,flight:{D:1,y0:500}};
  ink(ctx,v,'184,237,255',1);
  assert.equal(stops[0],0);
  assert(stops.at(-1)>0&&stops.at(-1)<1&&stops.every((k,i)=>!i||k>=stops[i-1]));
  assert.equal(ink(ctx,{...v,c:0,s:1},'184,237,255',1),'rgba(184,237,255,1)');
  verify();
  for(const mode of ['file','http','embedded','blocked','retry','slow','late','timeout'])await check(mode);
  console.log('OK — file, HTTP, embedded, fallback, retry, stationary redraw, Path2D reuse');
}
run().catch(error=>{console.error(error);process.exitCode=1});
