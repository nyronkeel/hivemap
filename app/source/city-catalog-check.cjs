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
Function('globalThis',source('city-aliases'))(packed);
Function('globalThis',source('city-locales'))(packed);
const locales=packed.cityLocales;
packed.cityLocales=null;
let releaseLabels;
const delayedLabels=new Promise(resolve=>{releaseLabels=resolve});
async function loadAsset(file){
  assert.equal(file,'city-locales.js');
  await delayedLabels;
  packed.cityLocales=locales;
}
const catalogSource=source('city-catalog').replace('return {get ready()',
  'return {audit:()=>({rows,extra,rowLabel,expand,matches,place,localized}),'+
  'async language(code){localized=await names("city-locales.js","cityLocales",code)},get ready()');
const {catalog,geo,Carto}=Function('globalThis','Worker','fetch','atlasScript','Hive','module',[
  source('projection'),catalogSource,source('cities'),
  'return {catalog:CityCatalog,geo:CityGeo,Carto}'
].join('\n'))(packed,LocalWorker,()=>assert.fail('search must stay local'),loadAsset,require('../hive.js'),undefined);
const search=(q,cc)=>new Promise(resolve=>catalog.search(q,resolve,cc));
const ids=places=>places.map(p=>p.id);
function checkCountries(){
  const i18n=Function('location','document',source('i18n')+';return HiveI18n')(
    {href:'https://example.test/'},{documentElement:{}});
  const list=Function(source('terrain/base/places')+';return NATIONS')();
  i18n.localizeCountries(list);
  const find=Function('NATIONS','HiveI18n','CityCatalog',source('city-ui')+';return countrySearch')(list,i18n,catalog);
  const codes=new Set();
  const names=new Set();
  for(const [country,labels] of i18n.countryLabels(list)){
    assert.match(country.iso,/^[A-Z]{2}$/);
    codes.add(country.iso);
    for(const text of labels){
      names.add(catalog.fold(text));
      const {names:matches,countryFirst}=find(text);
      assert(countryFirst&&matches.includes(country),country.code+' '+text);
      assert.equal(find('Test city, '+text).cc,country.iso,text);
      assert.equal(find(text+', Test city').cc,country.iso,text);
    }
    assert.equal(find('Test city, '+country.code).cc,country.iso);
  }
  assert.equal(codes.size,list.length);
  for(const query of ['Харьков, Украина','Україна, Харків','Kharkov, UA','Kharkiv, Ukraine'])
    assert.equal(find(query).cc,'UA',query);
  for(const query of ['London, UK','GB, London','London, United Kingdom'])
    assert.equal(find(query).cc,'GB',query);
  for(const query of ['XK, Pristina','Pristina, Kosovo','Косово, Приштина'])
    assert.equal(find(query).cc,'XK',query);
  assert.equal(find('US, Lebanon').cc,'US');
  for(const q of ['Bo, Sierra Leone','Bo, SLE','Bo, SL'])assert.equal(find(q).cc,'SL',q);
  assert.equal(find('GA').names[0].iso,'GA');
  assert.equal(find('49.98177, 36.25475').cc,undefined);
  console.log('Countries and territories',codes.size,'unique search keys',names.size);
  return i18n;
}
// Exercise the real projected-window cache in catalogue order. An urban
// outline can exclude its administrative centre, so test its actual
// boundary tiles as well. Neighbours may reuse a previous lookup.
function checkWindows(stride){
  const {rows,place}=catalog.audit();
  let centres=0,edges=0;
  for(let id=0;id<rows.length/5;id+=stride){
    const p=place(id),[u,v]=geo.tile(p.lat,p.lon);
    function check(x,y){
      const i=Math.floor(x),j=Math.floor(y);
      const expected=u-i-16384*Math.round((u-i)/16384);
      const found=geo.regions(i,j).some(r=>Math.abs(r.x-expected)<1e-8&&Math.abs(r.y+j-v)<1e-8);
      if(!found)assert.fail('Missing district for place '+id+' in '+i+'/'+j);
    }
    check(u,v);centres++;
    if(!p.measured)continue;
    for(const [lon,lat] of p.ring){
      const [x,y]=geo.tile(lat,lon);
      check((x+16384)%16384,y);
      edges++;
    }
  }
  console.log('District selection at',centres,'centres and',edges,'measured vertices');
}
function checkAll(){
  const i18n=checkCountries();
  const {rows,extra,rowLabel,expand,matches,place,localized}=catalog.audit();
  assert.equal(extra.length,rows.length/5);
  const regions=new Set();
  let variants=0,enriched=0,shared=0,maxGroup=0;
  let outlines=0,vertices=0,frames=0,maxError=0,farVertices=0;
  const wrap=lon=>lon-360*Math.round(lon/360);
  function checkLocation(lat,lon,id){
    // Measured vertices are offsets from the centre and may cross ±180°.
    const [tx,ty]=Carto.xy(lat,wrap(lon));
    const [a,b]=geo.fromDisk(tx,ty);
    let error=Math.max(Math.abs(a-lat),Math.abs(wrap(b-lon)));
    const f=geo.frame({tx,ty,ex:tx,ey:ty,D:0});
    if(Math.abs(lat)<=84){
      if(!f)assert.fail(`Missing district frame for place ${id} at ${lat}, ${lon}`);
      const [u,v]=geo.geo(f.left+f.ox,f.top+f.oy);
      error=Math.max(error,Math.abs(u-lat),Math.abs(wrap(v-lon)));
      frames++;
    }else assert.equal(f,undefined);
    if(!(error<1e-7))assert.fail(`Projection error ${error} for place ${id} at ${lat}, ${lon}`);
    maxError=Math.max(maxError,error);
  }
  // Group by exact key to test every namesake together. This avoids
  // rescanning the entire catalogue for each spelling.
  const groups=new Map(),indexed=[];
  for(let id=0;id<rows.length/5;id++){
    const row=rowLabel(id),p=place(id);
    assert.match(p.cc,/^[A-Z]{2}$/);
    assert.equal(p.cc,row.slice(0,2));
    assert.equal(p.name,localized[id]||row.slice(2).split('|')[0]);
    assert(Math.abs(p.lat)<=84&&Math.abs(p.lon)<=180);
    checkLocation(p.lat,p.lon,id);
    // The full-text index and geographic bucket index are independent.
    // Include coincident centres, rather than assuming a unique first hit.
    if(!catalog.near(p.lat,p.lon,.01).some(q=>q.id===id))
      assert.fail('Missing geographic lookup for '+id);
    if(p.measured){
      outlines++;
      assert(p.ring.length>=3);
      for(const [lon,lat] of p.ring){
        checkLocation(lat,lon,id);
        const dist=Math.hypot(lat-p.lat,wrap(lon-p.lon)*Math.cos(lat*Math.PI/180));
        if(dist*111.2>65){
          const hits=catalog.near(lat,wrap(lon),65,0,true);
          assert.equal(hits.filter(q=>q.id===id).length,1,'Missing or duplicate fringe of '+id);
          farVertices++;
        }
        vertices++;
      }
    }
    if(!regions.has(p.cc))assert(i18n.regionName(p.cc));
    regions.add(p.cc);
    const label=expand(row.slice(2),extra[id]);
    indexed.push(p.cc+'|'+catalog.fold(label));
    if(extra[id])enriched++;
    for(const name of label.split('|')){
      assert(name.length<=160);
      const key=catalog.fold(name);
      assert(key.length);
      assert(!key.includes('|'));
      const group=groups.get(key);
      if(group===undefined)groups.set(key,id);
      else if(typeof group==='number'){
        if(group!==id)groups.set(key,[group,id]);
      }else if(group.at(-1)!==id)group.push(id);
      variants++;
    }
  }
  console.log('Projected centres',rows.length/5,'measured outlines',outlines,'vertices',vertices,
    'fringe vertices beyond 65 km',farVertices,'district frames',frames,'maximum error in degrees',maxError);
  const population=id=>rows[id*5+2];
  for(const [key,group] of groups){
    const ids=typeof group==='number'?[group]:group;
    if(ids.length>1)shared++;
    maxGroup=Math.max(maxGroup,ids.length);
    const hits=matches(key);
    // A very populous prefix must never displace an exact name.
    hits.add(-1,'ZZ|'+key+'ville',1e9);
    for(const id of ids)hits.add(id,indexed[id],population(id));
    const ranked=ids.sort((a,b)=>population(b)-population(a));
    assert.deepEqual(hits.ids().slice(0,ids.length),ranked,key);
    for(const cc of new Set(ids.map(id=>indexed[id].slice(0,2)))){
      const local=matches(key,cc);
      local.add(-1,'ZZ|'+key,1e9);
      for(const id of ids)local.add(id,indexed[id],population(id));
      assert.deepEqual(local.ids(),ranked.filter(id=>indexed[id].startsWith(cc)),cc+' '+key);
    }
  }
  console.log('Places',rows.length/5,'country codes',regions.size,'names',variants,'enriched',enriched,
    'unique keys',groups.size,'shared keys',shared,'largest group',maxGroup);
}
async function test(){
  await catalog.ready;
  assert.equal(catalog.pending,false);
  assert.equal(packed.cityData,null);
  assert.equal(catalog.audit().localized,undefined);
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
  // Both of these tiles lie inside the measured Tokyo contour. Only
  // the eastern one has the city centre within the 65 km search disc.
  const [tokyo]=catalog.near(35.6895,139.69171,1);
  assert(tokyo.measured);
  const [tx,ty]=geo.tile(tokyo.lat,tokyo.lon);
  for(const col of [14520,14521]){
    const [lat,lon]=geo.geo(col+.5,6434.5);
    const km=111.2*Math.hypot((tokyo.lon-lon)*Math.cos(lat*Math.PI/180),tokyo.lat-lat);
    assert(Math.abs(km-(col===14520?66.23:64.53))<.01);
    assert.equal(ids(catalog.near(lat,lon,65)).includes(tokyo.id),km<=65);
    assert.equal(ids(catalog.near(lat,lon,65,0,true)).filter(i=>i===tokyo.id).length,1);
    const zone=geo.regions(col,6434).find(p=>Math.hypot(p.x+col-tx,p.y+6434-ty)<1e-8);
    assert(zone&&zone.left<0&&zone.right>1&&zone.top<0&&zone.bottom>1);
  }
  assert.equal(loads,0);
  const stale=()=>assert.fail('a cancelled query delivered results');
  catalog.search('london',stale);
  const normal=await search('SÃO-Paulo');
  assert.equal(normal[0]?.cc,'BR');
  assert(Math.abs(normal[0].lat+23.55)<.2&&Math.abs(normal[0].lon+46.63)<.2);
  assert(normal.length<=8);
  assert.deepEqual(ids(await search('sao paulo')),ids(normal));
  assert.equal(packed.cityAliases,null);
  // The pending optional language file must not block outlines, search,
  // or cancellation. Already-visible places update without a second search.
  catalog.onLabels(stale);
  const [result]=await search('Cologne','DE');
  const [cached]=catalog.near(result.lat,result.lon,1);
  assert.equal(result.name,'Köln');
  assert.equal(cached.name,'Köln');
  const updated=new Promise(resolve=>catalog.onLabels(resolve));
  releaseLabels();
  await updated;
  assert.equal(result.name,'Cologne');
  assert.equal(cached.name,'Cologne');
  assert.equal(packed.cityLocales,null);
  const cases=[
    ['FR',48.85,2.35,'Paris'],
    ['JP',35.69,139.69,'Tokyo','東京'],
    ['DE',48.14,11.58,'Munich','München'],
    ['CZ',50.08,14.42,'Prague','Praha'],
    ['UA',49.98,36.25,'Харьков','Харків','Kharkiv','Kharkov',"Khar'kov"],
    ['UA',50.45,30.52,'Київ','Киев','Kyiv','Kiev'],
    ['UA',49.84,24.02,'Львів','Львов','Lviv','Lvov'],
    ['UA',46.49,30.74,'Одеса','Одесса','Odesa','Odessa'],
    ['UA',48.47,35.04,'Дніпро','Днепр','Dnipro','Dnepr']
  ];
  for(const [cc,lat,lon,...queries] of cases)for(const q of queries){
    const [city]=await search(q);
    assert(city?.exact&&city.cc===cc&&Math.hypot(city.lat-lat,city.lon-lon)<.1,q);
  }
  const common=await search('San Antonio');
  assert(common.length>8);
  const namesakes=await search('San Antonio',common.at(-1).cc);
  assert(namesakes.some(p=>p.id===common.at(-1).id));
  assert(namesakes.every(p=>p.cc===common.at(-1).cc));
  if(process.argv.includes('--sample-windows'))checkWindows(101);
  if(process.argv.includes('--all')){checkWindows(1);checkAll()}
  assert.equal(loads,1);
  for(const [code,name] of Object.entries({ru:'Харьков',uk:'Харків',fr:'Kharkiv',
    de:'Charkiw',pl:'Charków',es:'Jarkov',pt:'Carcóvia',en:'Kharkiv'})){
    packed.cityLocales=locales;
    await catalog.language(code);
    const [city]=await search('Kharkov','UA');
    assert.equal(city.name,name,code);
    assert.equal(catalog.near(city.lat,city.lon,1)[0].name,name);
    if(process.argv.includes('--all')){
      const {localized,rowLabel,extra,expand}=catalog.audit();
      let translated=0;
      for(const [id,title] of localized.entries()){
        if(!title)continue;
        const label=expand(rowLabel(id).slice(2),extra[id]);
        assert(catalog.fold(label).split('|').includes(catalog.fold(title)),code+' '+title);
        translated++;
      }
      console.log(code,'localized labels distinct from primary names',translated);
    }
  }
  // A worker failing while a query is in flight must deliver the same
  // ranked aliases through the fallback, and never deliver them twice.
  const interrupted=search('são.paulo');
  worker.onerror();
  assert(worker.closed);
  assert.deepEqual(ids(await interrupted),ids(normal));
  catalog.search('london',stale);catalog.search('',null);
  const plain=await search('Sao-Paulo');
  assert.deepEqual(ids(plain),ids(normal));
  assert.equal((await search('Харьков','UA'))[0]?.name,'Kharkiv');
  assert.equal((await search('Kharkov'))[0]?.cc,'UA');
  assert.equal((await search('Київ'))[0]?.name,'Kyiv');
  assert.equal(loads,1);
  console.log('OK — packed places, nearby lookup, mapped and estimated outlines, worker search, cancellation, fallback');
}
const timer=setTimeout(()=>assert.fail('search timed out'),process.argv.includes('--all')?60000:9000);
test().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>clearTimeout(timer));
