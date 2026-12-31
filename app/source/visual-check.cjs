'use strict';
const assert=require('node:assert/strict');
const fs=require('fs'),read=n=>fs.readFileSync(__dirname+'/../'+n+'.js','utf8'),app=read('app')
const code=['scene','catalog','starlight','sky','observer-math','flight'].map(read).join('\n')+'\n'+app.slice(app.indexOf("function getView"),app.indexOf("function render()"))
let check=Function('assert','Astronomy','Carto',code+`
  const innerWidth=375,innerHeight=660, gpu=true, Lookout={flat:()=>true},$=()=>({getBoundingClientRect:()=>({top:463})}),o={outer:false,radius:100,domeKm:16000,terrain:105}, tiled=()=>true
  let layout
  const time=Date.UTC(2026,8,26,7,40), lat=-7.741,lon=-33.620,ref=ObserverMath.frame(0,0,time,false)
  const [tx,ty]=Carto.xy(lat,lon)
  const ls=Starlight.points.filter(p=>p.mag<=3.1).map(p=>{const b=ref.at(p);return [Math.asin(clamp(b.north,-1,1))/RAD,Math.atan2(b.east,b.up)/RAD]})
  for(const [tilt,zoom] of [[90,1],[4,2000],[9,4096],[10,2000],[10,33554432],[12,33554432]]){
    const v=getView({tilt,zoom,tx:zoom===1?0:tx,ty:zoom===1?0:ty,yaw:0});v.adjusted=true
    const visible=p=>p&&p[0]>=0&&p[0]<375&&p[1]>=0&&p[1]<660;
    const points=ls.map(pair=>mapAnchor(v,...pair)).filter(visible)
    if(zoom===1)assert(points.length>100)
    else assert.equal(points.length,0)
    if(zoom===4096)assert(ls.map(pair=>project(v,...pair)).filter(visible).length>20)
  }
  const [x,y]=Carto.xy(30,-8),view=getView({tilt:7,zoom:157,tx:x,ty:y,yaw:0});view.adjusted=true;
  assert(mapAnchor(view,30,-8));assert.equal(mapAnchor(view,60,10),null);
`)
check(assert,require('../vendor/astronomy.js'),require('../projection.js'))
// Toolbar credits can move the clock between two pointer events. A
// round trip at grazing incidence must retain the eye and projection.
const drag=Function('assert','innerWidth','innerHeight',code+`
  const OUTER_RATIO=123/448,gpu=true, Lookout={flat:()=>false}, tiled=()=>true, matchMode=()=>{};
  const o={outer:true,hive:true,radius:100,domeKm:16000,terrain:0};
  const cam={tx:.03,ty:.247,yaw:37,tilt:5,zoom:8192},goal={...cam};
  let layout,dirty=false,offset=6;
  const $=selector=>({getBoundingClientRect:()=>selector==='.clock'?
    {top:innerHeight-64-offset,height:64}:{bottom:54}});
  const before=centralView(goal);
  pan(0,-173);
  offset=36;layout=null;
  pan(0,173);
  const after=centralView(goal);
  assert(Math.hypot(goal.tx-cam.tx,goal.ty-cam.ty)*before.r<1e-6,'camera drift on credit change');
  assert.equal(after.r,before.r);
  assert.equal(after.flight.y0,before.flight.y0);
`);
for(const [w,h] of [[960,540],[900,690],[391,802]])drag(assert,w,h);
// Splitting the same physical point between two adjacent city windows
// must preserve every phase, including at the extremes of the tile grid.
const origin=Function(read('waves')+';return setWaterOrigin')();
function phases(x,y){
  const p=[],push=(_, ...v)=>p.push(...v);
  origin({uniform3f:push,uniform4f:push},{},x,y);
  return p;
}
for(const direction of [-1,1]){
  const x=direction*8189*56,y=-x;
  const previous=phases(x,y),next=phases(x+56,y-56);
  const a=phases(73.123,51.356),b=phases(17.123,107.356);
  assert.equal(previous.length,11);
  previous.forEach((v,i)=>{
    assert(Math.abs(v)<2*Math.PI);
    const diff=v+a[i]-next[i]-b[i];
    assert(Math.abs(Math.cos(diff)-1)<1e-10);
  })
}
async function cacheTest(){
  const requested=[],decoded=[]
  let bad=true,offline=false
  const get=Function('window','location','fetch','createImageBitmap','Image',
    read('resources')+'\nreturn hiveImage')({}, {protocol:'http:'},async src=>{
      requested.push(src);if(offline)throw Error('offline')
      return {ok:true,blob:async()=>Object.assign(new Blob([src]),{bad})}
    },async (blob,options)=>{
      if(blob.bad)throw Error('bad bitmap')
      decoded.push(options.resizeWidth);return options
    },class {decode(){assert.match(this.src,/^blob:/);return Promise.reject(Error('no fallback'))}})
  await assert.rejects(get('hive',1024),/no fallback/)
  bad=false
  const keys=['hive','basin','ledge']
  for(const key of keys)await get(key,1024)
  offline=true
  for(const key of keys)await get(key,2048)
  assert.deepEqual(requested,['terrain/hive.webp','terrain/hive.webp','terrain/basin.webp','terrain/ledge.jpg'])
  assert.deepEqual(decoded,[1024,1024,1024,2048,2048,2048])
  const missing=Function('window','location','fetch','createImageBitmap','Image',
    read('resources')+'\nreturn hiveImage')({},{protocol:'https:'},async()=>({ok:false,status:404}),
    ()=>assert.fail('missing data'),class {constructor(){assert.fail('duplicate image request')}})
  await assert.rejects(missing('ledge',512),/HTTP 404/)
  console.log('Map annotation horizon, failed image retry and offline hive re-entry OK')
}
async function surfaceStreamTest(){
  const code=read('surface');
  const start=code.indexOf('  const dayTexture='),end=code.indexOf('  draw.terrainLinks=0;',start);
  const setup=Function('gl',code.slice(start,end)+';return {uploadBase,dayTexture}');
  const init=Function('window','location','fetch','createImageBitmap',
    'let moon;const makeMoon=x=>x;\n'+read('resources')+'\nreturn loadSurfaceImages');
  for(const fail of [false,true]){
    let resume,offline=false,bytes=0,peak=0,requests=0;
    const day=new Promise(resolve=>{resume=resolve});
    const load=init({},{protocol:'http:'},async src=>{
      requests++;assert(!offline);return {ok:true,blob:async()=>src};
    },async (src,{resizeWidth:width,resizeHeight:height})=>{
      // The first independent upload can succeed while day is still pending.
      if(src.endsWith('day.jpg'))await day;
      if(src.endsWith('land.png'))resume();
      bytes+=width*height*4;peak=Math.max(peak,bytes);
      return {src,width,height,close(){
        assert(this.width);this.width=0;bytes-=width*height*4;
      }};
    });
    const bound=[],slices=[];
    let slot;
    const {uploadBase,dayTexture}=setup(new Proxy({
      TEXTURE0:0,createTexture:()=>({}),activeTexture:i=>{slot=i},
      bindTexture:(_,tex)=>{bound[slot]=tex},
      texSubImage3D:(...a)=>slices.push(a.at(-1).src),
      texImage2D(){
        if(fail&&slot===2)throw Error('lost before day');
      }
    },{get:(o,k)=>o[k]??(()=>{})}));
    const base={};
    base.ready=load(false,true,base);
    if(fail){
      await assert.rejects(uploadBase(base),/lost before day/);
      const partial=await base.ready;
      assert(base.partial&&partial.day&&!partial.ice);
      for(const img of Object.values(partial))img.close();
      offline=true;
      const recovered=await load(true,false);
      assert.deepEqual(Object.keys(recovered).sort(),['day','elevation','ice','land','lights','overview','pack']);
      for(const img of Object.values(recovered))img.close();
    }else{
      const images=await uploadBase(base);
      // The camera samples both outer height sources after the GPU upload.
      assert.deepEqual(Object.keys(images).sort(),['elevation','overview','realms']);
      assert(images.overview.width>0&&images.realms.width>0,'outer height maps closed before sampling');
      assert.equal(bound[0],dayTexture);
      assert.equal(bound.filter(Boolean).length,8);
      assert.deepEqual(slices.map(s=>s.split('/').pop()),['elevation-gpu.png','pack.png','materials.jpg']);
      assert(peak<=64*1024*1024,'decoded maps accumulated before upload');
      for(const img of Object.values(images))img.close();
    }
    assert.equal(requests,10);assert.equal(bytes,0);assert.equal(base.upload,null);
  }
  console.log('Out-of-order texture upload and offline Canvas recovery OK');
}
async function surfaceTest(){
  const init=Function('window','location','fetch','createImageBitmap',
    'let moon;const makeMoon=x=>x;\n'+read('resources')+'\nreturn loadSurfaceImages');
  for(const [search,saved,expected] of [
    ['',null,'original'],['','generated','generated'],
    ['?surface=original','generated','original'],['?surface=generated','original','generated'],
    ['?surface=invalid','blocked','original']
  ]){
    const window={get localStorage(){
      if(saved==='blocked')throw Error('Storage disabled');
      return {getItem:key=>key==='hivemap.surface'?saved:null};
    }};
    const load=init(window,{protocol:'https:',search},async src=>({ok:true,blob:async()=>src}),
      async (src,options)=>({src,...options}));
    assert.equal(window.surfaceSource,expected);
    for(const small of [true,false]){
      const canvas=await load(small,false),gl=await load(small,true);
      assert.equal(canvas.overview.src,'terrain/base/bays.webp');
      assert.equal(canvas.land.src,'terrain/base/land.png');
      assert.equal(canvas.pack.src,'terrain/base/pack.png');
      const base=expected==='generated'?'terrain/generated/base/':'terrain/base/';
      for(const [k,name] of Object.entries({day:'day.jpg',ice:'ice-gpu.png',lights:'lights.jpg',materials:'materials.jpg'})){
        assert.equal(gl[k].src,base+name);
      }
      assert.deepEqual(Object.keys(gl).filter(k=>!(k in canvas)).sort(),['materials','realms']);
      for(const key of Object.keys(canvas))assert.deepEqual(canvas[key],gl[key]);
    }
  }
  const code=read('fallback'),draws=[];
  // Canvas must use the same red-only relief and world scale regardless
  // of decode size. The startup bitmap is closed before the first draw.
  const rock=Function('layer','ctx',
    code.slice(code.indexOf('  function rockPattern('),code.indexOf('  let rock=null;'))+';return rockPattern')(
    width=>({
      canvas:{width},drawImage(){},
      getImageData(){return {data:new Uint8ClampedArray([110,9,4,255,110,212,190,255,145,9,4,255])}},
      putImageData({data}){this.canvas.data=data}
    }),
    {createPattern({data},mode){
      assert.equal(mode,'repeat');
      return {data,setTransform(matrix){this.matrix=matrix}};
    }});
  assert.equal(rock(null),null);
  const small=rock({width:512}),large=rock({width:1024});
  assert.deepEqual([...small.data.slice(0,8)],[128,128,128,255,128,128,128,255]);
  assert(small.data[8]>small.data[0]);
  for(const key of ['a','b','c','d'])assert.equal(small.matrix[key],2*large.matrix[key]);
  const ctx=new Proxy({drawImage(image){draws.push([image,this.filter])}},{get:(obj,key)=>obj[key]??(()=>{})});
  const backdrop=Function('Hive','world','ctx','canvas','clamp',
    code.slice(code.indexOf('  function drawChart('),code.indexOf('  // Keep the 2-D renderer useful'))+';return backdrop')(
    require('../hive.js'),{guide:'chart',hive:'neighbors'},ctx,{width:500,height:500},x=>x);
  for(const atlas of [false,true])for(const expanded of [false,true])for(const hive of [false,true]){
    draws.length=0;
    backdrop({x:250,y:250,r:300,a:0,s:1},{outer:true,atlas,expanded,hive,brightness:70,fog:0,fogTime:0});
    assert.deepEqual(draws,(hive?['neighbors','chart']:['chart']).map(key=>[key,'brightness(70%)']));
  }
  console.log('Canvas and WebGL load the same chart at both resolutions, including the first frame');
}
Promise.all([cacheTest(),surfaceTest(),surfaceStreamTest()]).catch(e=>{console.error(e);process.exitCode=1})
