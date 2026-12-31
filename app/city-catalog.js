'use strict';
// Spatial lookup touches only the visible degree cells. Leave names as UTF-8
// and outlines as signed offsets until a record is actually needed.
const CityCatalog=(()=>{
  let bytes,view,rows,textStart,ringsStart,worker,request=0,reply;
  const cells=new Uint32Array(64801),decoder=new TextDecoder();
  // CityGeo reuses projections within four z14 tiles of the lookup centre.
  // Latitude spans at most as many degrees as longitude in Mercator.
  const margin=4*360/16384,fringes=[];
  function indexFringe(i,offset){
    let k=ringsStart+offset;
    const n=bytes[k++];
    let dx=0,dy=0;
    for(let j=0;j<n;j++,k+=4){
      dx=Math.max(dx,Math.abs(view.getInt16(k,true)));
      dy=Math.max(dy,Math.abs(view.getInt16(k+2,true)));
    }
    // At most .3 degrees on each axis plus the window fits inside
    // the 65 km search disc even at the equator. Keep the others as
    // bounds only, without expanding any rings or decoding names.
    if(dx>3000||dy>3000)fringes.push({i,dx:dx/1e4+margin,dy:dy/1e4+margin});
  }
  // The full index is only needed for a place search or a close approach.
  // An overview, a hive flight and a zoomed-out map use just city-packs.js.
  let loading,pending=true,version,aliases,extra,localized,refresh;
  function unpack(data){
    const compressed=Uint8Array.fromBase64?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),c=>c.charCodeAt(0));
    return new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')));
  }
  async function decode(){
    if(!globalThis.cityData)await atlasScript('city-data.js');
    // The gzip trailer contains both the checksum and uncompressed size.
    // Never use row offsets belonging to a different edition of the pack.
    version=globalThis.cityData.slice(-16);
    const response=unpack(globalThis.cityData);
    globalThis.cityData=null;
    const raw=await response.arrayBuffer();
    view=new DataView(raw);bytes=new Uint8Array(raw);
    const count=view.getUint32(0,true);
    rows=new Int32Array(raw,8,count*5);
    textStart=8+rows.byteLength;ringsStart=textStart+view.getUint32(4,true);
    let b=0;
    for(let i=0;i<count;i++){
      const key=Math.floor(rows[i*5]/1e5+90)*360+Math.floor(rows[i*5+1]/1e5+180)%360;
      while(b<=key)cells[b++]=i;
      if(rows[i*5+4])indexFringe(i,rows[i*5+4]);
    }
    cells.fill(count,b);
  }
  async function names(file,key,field){
    if(!globalThis[key])await atlasScript(file);
    const data=globalThis[key];
    globalThis[key]=null;
    if(data.version!==version)throw Error('Place index version mismatch');
    const lines=(await unpack(data[field]).text()).split('\n');
    if(lines.length!==rows.length/5)throw Error('Unexpected place name count');
    return lines;
  }
  async function loadAliases(){
    extra=await names('city-aliases.js','cityAliases','data');
  }
  async function localize(){
    const code=typeof HiveI18n==='undefined'?'en':HiveI18n.language;
    try{localized=await names('city-locales.js','cityLocales',code)}
    catch(error){
      localized=[];refresh=null;
      console.warn('Localized place names unavailable',error);
      return;
    }
    if(typeof dirty!=='undefined')dirty=true;
    const callback=refresh;refresh=null;
    callback?.();
  }
  // Only the open search can need a relabel. Do not retain a chain
  // of stale DOM nodes if the optional request never completes.
  function onLabels(callback){
    if(!localized)refresh=callback;
  }
  function load(){
    return loading??=decode().then(()=>{
      // Geometry and search can use the base index immediately.
      void localize();
    }).catch(error=>{console.warn('Place index unavailable',error)}).finally(()=>{
      pending=false;
      if(typeof dirty!=='undefined')dirty=true;
    });
  }
  function place(id){
    const j=id*5,start=textStart+rows[j+3];
    let end=start+2;
    while(bytes[end]!==10&&bytes[end]!==124)end++;
    const lat=rows[j]/1e5,lon=rows[j+1]/1e5;
    let ring,primary;
    return {id,lat,lon,population:rows[j+2],cc:String.fromCharCode(bytes[start],bytes[start+1]),
      // Cached urban groups keep their outlines when names arrive.
      get name(){return localized?.[id]||(primary??=decoder.decode(bytes.subarray(start+2,end)))},
      measured:!!rows[j+4],
      get ring(){
        if(!rows[j+4])return null;
        if(!ring){
          let k=ringsStart+rows[j+4],n=bytes[k++];
          ring=[];
          for(let a=0;a<n;a++,k+=4)ring.push([lon+view.getInt16(k,true)/1e4,lat+view.getInt16(k+2,true)/1e4]);
        }
        return ring;
      }};
  }
  function near(lat,lon,km,minPop=0,forBlocks=false,limit=Infinity){
    if(!rows||!Number.isFinite(lat+lon+km))return [];
    const radius=km/111.2,cos=Math.max(.03,Math.cos(lat*Math.PI/180)),dx=Math.min(179,radius/cos);
    const result=[];
    for(let y=Math.max(0,Math.floor(lat+90-radius));y<=Math.min(179,Math.floor(lat+90+radius));y++){
      for(let x=Math.floor(lon-dx+180);x<=Math.floor(lon+dx+180);x++){
        const key=y*360+(x+360)%360;
        for(let i=cells[key];i<cells[key+1];i++){
          if(rows[i*5+2]<minPop)continue;
          const u=((rows[i*5+1]/1e5-lon+540)%360-180)*cos,v=rows[i*5]/1e5-lat,d=u*u+v*v;
          if(d>radius*radius)continue;
          // Reject remote point-only suburbs before decoding their names.
          if(forBlocks&&!rows[i*5+4]&&d>((Math.max(1.12,Math.sqrt((rows[i*5+2]||10000)/12500)*1.6)+12)/111.2)**2)continue;
          result.push([d,i]);
        }
      }
    }
    // Large measured regions can reach far beyond the centre lookup.
    // Only the block generator needs them. Preserve ordinary proximity
    // queries and the single copy already included inside the disc.
    if(forBlocks)for(const area of fringes){
      const i=area.i,v=rows[i*5]/1e5-lat;
      if(Math.abs(v)>area.dy||rows[i*5+2]<minPop)continue;
      const u=(rows[i*5+1]/1e5-lon+540)%360-180;
      if(Math.abs(u)>area.dx)continue;
      const x=u*cos,d=x*x+v*v;
      if(d>radius*radius)result.push([d,i]);
    }
    return result.sort((a,b)=>a[0]-b[0]).slice(0,limit).map(a=>place(a[1]));
  }
  // Both lookup paths fold and rank the same aliases. Keep up to eight
  // suggestions, plus any further exact matches.
  function fold(s){
    return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f\s.'’ʼ-]/g,'');
  }
  function expand(label,line){
    return line?label+'|'+line:label;
  }
  function matches(q,cc){
    const hits=[],prefix='|'+q,exact=prefix+'|';
    function add(id,label,pop){
      if(cc&&!label.startsWith(cc)||!label.includes(q))return;
      const rank=label.endsWith(prefix)||label.includes(exact)?2:label.includes(prefix)?1:0;
      if(q.length<2&&rank!==2)return;
      let i=0;
      while(i<hits.length&&(hits[i].rank>rank||hits[i].rank===rank&&hits[i].pop>=pop))i++;
      // Do not hide smaller namesakes beyond the suggestions limit.
      if(i<8||rank===2){
        hits.splice(i,0,{id,pop,rank});
        if(hits.length>8&&hits.at(-1).rank!==2)hits.pop();
      }
    }
    return {add,ids:()=>hits.map(h=>h.id)};
  }
  // Normalize once, off the animation thread and only after the first search.
  function searchTask(){
    let names,pop;
    onmessage=({data})=>{
      if(data.names){
        names=new TextDecoder().decode(data.names).trimEnd().split('\n').map((s,i)=>
          s.slice(0,2)+'|'+fold(expand(s.slice(2),data.extra?.[i])));
        pop=data.pop;return;
      }
      const hits=matches(data.q,data.cc);
      for(let i=0;i<names.length;i++)hits.add(i,names[i],pop[i]);
      postMessage({id:data.id,ids:hits.ids()});
    };
  }
  function rowLabel(i){
    const at=i*5+3;
    const end=at+5<rows.length?textStart+rows[at+5]:ringsStart;
    return decoder.decode(bytes.subarray(textStart+rows[at],end-1));
  }
  let currentQuery,currentCountry;
  function deliver({id,ids}){
    if(id!==request||!reply)return;
    const callback=reply;
    reply=null;
    callback(ids.map(i=>{
      const p=place(i);
      const label=expand(rowLabel(i).slice(2),extra[i]);
      p.exact=label.split('|').some(s=>fold(s)===currentQuery);
      return p;
    }));
  }
  // Restricted browsers can block worker creation. Scan in short chunks
  // only on that path, and abandon a stale query at the next yield.
  async function localSearch(q,id,cc){
    const hits=matches(q,cc),max=rows.length/5;
    for(let i=0;i<max&&request===id;i++){
      const label=rowLabel(i);
      hits.add(i,label.slice(0,2)+'|'+fold(expand(label.slice(2),extra?.[i])),rows[i*5+2]);
      if(i%4096===4095)await new Promise(r=>setTimeout(r,0));
    }
    deliver({id,ids:hits.ids()});
  }
  function search(q,callback,cc){
    request++;reply=refresh=null;
    const key=fold(q);
    if(!key||key.includes('|'))return;
    if(pending){
      const id=request;
      return load().then(()=>{if(request===id)return search(q,callback,cc)});
    }
    if(!rows){callback([]);return}
    if(!extra){
      const id=request;
      aliases??=loadAliases().catch(error=>{extra=[];console.warn('Additional place names unavailable',error)});
      return aliases.then(()=>{if(request===id)return search(q,callback,cc)});
    }
    currentQuery=key;currentCountry=cc;reply=callback;
    if(worker===false)return localSearch(key,request,cc);
    if(!worker){
      let url;
      try{
        const src=[fold,expand,matches,'('+searchTask+')()'].join('\n');
        url=URL.createObjectURL(new Blob([src],{type:'text/javascript'}));
        worker=new Worker(url);
      }catch{worker=false}
      finally{if(url)URL.revokeObjectURL(url)}
      if(!worker)return localSearch(key,request,cc);
      const names=bytes.slice(textStart,ringsStart),pop=new Uint32Array(rows.length/5);
      for(let i=0;i<pop.length;i++)pop[i]=rows[i*5+2];
      worker.onerror=()=>{
        if(!worker)return;
        worker.terminate();worker=false;
        if(reply)localSearch(currentQuery,request,currentCountry);
      };
      worker.onmessage=({data})=>{if(worker)deliver(data)};
      worker.postMessage({names,pop,extra},[names.buffer,pop.buffer]);
    }
    worker.postMessage({id:request,q:key,cc});
  }
  function dry(lat,lon){
    return (CityCoast.shore(lat,lon)??1)>=.56;
  }
  return {get ready(){return load()},get pending(){return pending},near,search,onLabels,dry,fold};
})();
