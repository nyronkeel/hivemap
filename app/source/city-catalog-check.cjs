'use strict';
// Load the published city pack and run the actual inline worker source, offline.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {resolveObjectURL}=require('node:buffer');
const source=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
let worker,loads=0;
class LocalWorker{
  constructor(url){
    worker=this;loads++;
    this.ready=resolveObjectURL(url).text().then(code=>
      Function('postMessage','let onmessage;\n'+code+';return onmessage')(data=>this.onmessage({data})));
  }
  postMessage(message,transfer=[]){
    const data=structuredClone(message,{transfer});
    this.ready.then(receive=>{if(!this.closed)receive({data})});
  }
  terminate(){this.closed=true}
}
const packed={};
Function('globalThis',source('city-data'))(packed);
const {catalog,geo}=Function('globalThis','Worker','fetch',[
  'let cityData=globalThis.cityData;',source('city-catalog'),source('cities'),
  'return {catalog:CityCatalog,geo:CityGeo}'
].join('\n'))(packed,LocalWorker,()=>assert.fail('search must stay local'));
const search=q=>new Promise(resolve=>catalog.search(q,resolve));
const ids=places=>places.map(p=>p.id);
async function test(){
  await catalog.ready;
  assert.equal(packed.cityData,null);
  assert.equal(loads,0);
  const city=catalog.near(51.5,-.12,35);
  assert(city.length>5);
  const distance=p=>Math.hypot(p.lat-51.5,(p.lon+.12)*Math.cos(51.5*Math.PI/180));
  assert(city.every((p,i)=>distance(p)<=35/111.2&&(!i||distance(p)>=distance(city[i-1]))));
  assert.deepEqual(ids(catalog.near(51.5,-.12,35,0,false,3)),ids(city.slice(0,3)));
  const large=catalog.near(51.5,-.12,35,1000000);
  assert(large.some(p=>p.cc==='GB'&&p.name==='London'));
  assert(large.every(p=>p.population>=1000000));
  const mapped=city.find(p=>p.measured),point=city.find(p=>!p.measured);
  assert(mapped&&point);
  assert(mapped.ring.length>=3&&mapped.ring.every(([lon,lat])=>
    Math.abs(lon-mapped.lon)<3.28&&Math.abs(lat-mapped.lat)<3.28));
  assert.equal(geo.outline(mapped),mapped.ring);
  assert.equal(point.ring,null);
  const fallback=geo.outline(point);
  assert(fallback.length>=4);assert.deepEqual(fallback[0],fallback.at(-1));
  assert.deepEqual(geo.outline(point),fallback);
  assert.deepEqual(ids(catalog.near(-17.77,178.32,120)),ids(catalog.near(-17.77,-181.68,120)));
  assert.equal(loads,0);
  const stale=()=>assert.fail('a cancelled query delivered results');
  catalog.search('london',stale);
  const normal=await search('SÃO-Paulo');
  assert.equal(normal[0]?.cc,'BR');
  assert(Math.abs(normal[0].lat+23.55)<.2&&Math.abs(normal[0].lon+46.63)<.2);
  assert(normal.length<=8);
  assert.deepEqual(ids(await search('sao paulo')),ids(normal));
  assert.equal(loads,1);
  // A worker failing while a query is in flight must deliver the same
  // ranked aliases through the fallback, and never deliver them twice.
  const interrupted=search('são.paulo');
  worker.onerror();
  assert(worker.closed);
  assert.deepEqual(ids(await interrupted),ids(normal));
  catalog.search('london',stale);catalog.search('',null);
  const plain=await search('Sao-Paulo');
  assert.deepEqual(ids(plain),ids(normal));
  assert.equal(loads,1);
  console.log('OK — packed places, nearby lookup, mapped and estimated outlines, worker search, cancellation, fallback');
}
const timer=setTimeout(()=>assert.fail('search timed out'),9000);
test().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>clearTimeout(timer));
