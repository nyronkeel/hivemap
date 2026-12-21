// node source/orloj-check.cjs
const fs=require('node:fs'),assert=require('node:assert/strict');
const Orloj=Function(fs.readFileSync(__dirname+'/../orloj.js','utf8')+';return Orloj')();
const d=Math.PI/180;
const p={time:Date.UTC(2026,11,15,12),lon:14.42,frame:{},sky:{sun:{lat:8,lon:14.42},moon:{lat:20,lon:7}}};
let count=0;
for(const lat of [-90,-65,-18,-.00001,0,45,50.08,80,90])for(let i=0;i<24;i++){
  p.lat=lat;p.frame.lst=i*15;p.sky.moon.lon=124-16*i;
  const g=Orloj.geometry({...p,mechanical:true});
  for(const body of [g.sun,g.moon]){
    const r=Math.hypot(body.xy[0]-g.z[0],body.xy[1]-g.z[1]);
    assert(Math.abs(r-g.zr)<1e-10,'The mechanical hand must follow the eccentric zodiac');
    assert(Math.abs(Math.cos(body.ha)+body.xy[1]/body.r)<1e-10);
  }
  for(let j=0;j<72;j++){
    const step=(g.angle(j*5*d)-g.angle((j+1)*5*d)+360*d)%(360*d);
    assert(step<.16 && step>.04,'Ecliptic divisions must run counterclockwise');
  }
  const {sun}=Orloj.geometry(p);
  assert(Math.abs(sun.dec-8*d)<1e-10&&sun.xy[0]===0&&sun.xy[1]<0);
  const horizon=g.altitude(0);
  if(!lat)assert(horizon.line===0);
  else if(Math.abs(lat)>1e-4){
    // At H = ±90°, dec = 0 the equator always intersects the horizon.
    assert(Math.abs(Math.hypot(g.eq,horizon.y)-horizon.r)<1e-9);
  }
  count++;
}
console.log('OK',count,'astrolabe geometries, including both poles and the equator');

// Verify the same 5 mm fixed-point geometry that the browser unpacks.
const mesh=fs.readFileSync(__dirname+'/../orloj-model.js','utf8').match(/const hallMesh='([^']+)'/)[1];
const data=require('node:zlib').gunzipSync(Buffer.from(mesh,'base64'));
const n=data.readUInt32LE(0),start=4+n*8,parts=new Set();
let peak=0;
assert(n>0&&n<65536&&data.length>start&&(data.length-start)%6===0);
for(let i=4;i<start;i+=8){
  const y=data.readInt16LE(i+2),z=data.readInt16LE(i+4),part=data.readInt16LE(i+6);
  peak=Math.max(peak,z);parts.add(part);
  if(part===8||part===9){
    assert.equal(y,1702);
    assert(Math.abs(z-(part===8?1700:850))<=350);
  }
}
assert.equal(peak,13900);
for(const id of [8,9,10])assert(parts.has(id));
for(let i=start;i<data.length;i+=2)assert(data.readUInt16LE(i)<n);
console.log('OK — 69.5 m tower, astronomical dial, calendar and turret clocks');

// Drive script failure and recovery with a manual timer. Keep the real
// model decoder and replace only the browser and graphics context.
async function recovery(failures,leave=false){
  let requests=0,links=0,releases=0,textures=0,timer,uploaded;
  const noop=()=>{},flush=()=>new Promise(resolve=>setImmediate(resolve));
  const env={
    CityGeo:{geo:()=>[50,14]},layer:noop,console:{warn:noop},
    createShaderBatch:()=>({begin:()=>({shader:noop,program:{}}),ready:async()=>{links++}}),
    releaseMapProgram:()=>releases++,
    load:async name=>{
      assert.equal(name,'orloj-model.js');
      if(++requests<=failures)throw Error('Temporary model failure');
      return mesh;
    },
    setTimeout:fn=>{assert(!timer);timer=fn;return fn},
    clearTimeout:id=>{if(timer===id)timer=null},
    THREE:{InterleavedBuffer:class{},InterleavedBufferAttribute:class{},BufferAttribute:class{},
      BufferGeometry:class{setAttribute(){}setIndex(){}dispose(){}}}
  };
  const source=fs.readFileSync(__dirname+'/../orloj-tower.js','utf8');
  const hall=Function(...Object.keys(env),source+
    ';let hallMesh,dirty=false;async function atlasScript(name){hallMesh=await load(name)}return TownHall')(...Object.values(env));
  const gl={getUniformLocation:noop,deleteTexture:noop,createTexture(){textures++;uploaded();return {}}};
  const district=hall.create(gl);
  await flush();
  assert.equal(requests,1);assert(timer);assert.equal(district.bytes,0);
  if(leave){
    district.dispose();assert(!timer);
    await hall.preload();await flush();
    assert.equal(textures,0);assert.equal(releases,1);
    return;
  }
  const done=new Promise(resolve=>{uploaded=resolve});
  const retry=timer;timer=null;retry();await flush();
  assert.equal(requests,2);assert(!timer);
  if(failures===2){
    assert.equal(district.bytes,0);
    await hall.preload();
  }
  let timeout;
  try{
    await Promise.race([done,new Promise((_,reject)=>{
      timeout=setTimeout(()=>reject(Error('Tower did not recover')),3000);
    })]);
  }finally{clearTimeout(timeout)}
  await hall.preload();await flush();
  assert(district.bytes>data.length);assert.equal(requests,failures+1);
  assert.equal(textures,1);assert.equal(links,1);
  district.dispose();assert.equal(releases,1);
}
recovery(1).then(()=>recovery(2)).then(()=>recovery(1,true))
  .then(()=>console.log('OK — bounded tower retry, revisit and cancellation'))
  .catch(error=>{console.error(error);process.exitCode=1});
