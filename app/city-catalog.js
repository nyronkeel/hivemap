'use strict';
// Spatial lookup touches only the visible degree cells. Leave names as UTF-8
// and outlines as signed offsets until a record is actually needed.
const CityCatalog=(()=>{
  let bytes,view,rows,textStart,ringsStart,worker,request=0,reply;
  const cells=new Uint32Array(64801),decoder=new TextDecoder();
  // The full index is only needed for a place search or a close approach.
  // An overview, a hive flight and a zoomed-out map use just city-packs.js.
  let loading, pending=true;
  async function decode(){
    if(!globalThis.cityData)await atlasScript('city-data.js');
    const compressed=Uint8Array.fromBase64?Uint8Array.fromBase64(cityData):Uint8Array.from(atob(cityData),c=>c.charCodeAt(0));
    globalThis.cityData=null;
    const raw=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    view=new DataView(raw);bytes=new Uint8Array(raw);
    const count=view.getUint32(0,true);
    rows=new Int32Array(raw,8,count*5);
    textStart=8+rows.byteLength;ringsStart=textStart+view.getUint32(4,true);
    let b=0;
    for(let i=0;i<count;i++){
      const key=Math.floor(rows[i*5]/1e5+90)*360+Math.floor(rows[i*5+1]/1e5+180)%360;
      while(b<=key)cells[b++]=i;
    }
    cells.fill(count,b);
  }
  function load(){
    return loading??=decode().catch(error=>{console.warn('Place index unavailable',error)}).finally(()=>{
      pending=false;
      if(typeof dirty!=='undefined')dirty=true;
    });
  }
  function place(id){
    const j=id*5,start=textStart+rows[j+3];
    let end=start+2;
    while(bytes[end]!==10&&bytes[end]!==124)end++;
    const lat=rows[j]/1e5,lon=rows[j+1]/1e5;
    let ring;
    return {id,lat,lon,population:rows[j+2],cc:String.fromCharCode(bytes[start],bytes[start+1]),
      name:decoder.decode(bytes.subarray(start+2,end)),measured:!!rows[j+4],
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
    return result.sort((a,b)=>a[0]-b[0]).slice(0,limit).map(a=>place(a[1]));
  }
  // Both lookup paths fold and rank the same aliases. Retain the eight
  // best matches as we scan, even for very common two-letter queries.
  function fold(s){
    return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f\s.\-]/g,'');
  }
  function matches(q){
    const hits=[],prefix='|'+q,exact=prefix+'|';
    function add(id,label,pop){
      if(!label.includes(q))return;
      const rank=label.endsWith(prefix)||label.includes(exact)?2:label.includes(prefix)?1:0;
      let i=0;
      while(i<hits.length&&(hits[i].rank>rank||hits[i].rank===rank&&hits[i].pop>=pop))i++;
      if(i<8){
        hits.splice(i,0,{id,pop,rank});
        if(hits.length>8)hits.pop();
      }
    }
    return {add,ids:()=>hits.map(h=>h.id)};
  }
  // Normalize once, off the animation thread and only after the first search.
  function searchTask(){
    let names,pop;
    onmessage=({data})=>{
      if(data.names){
        names=new TextDecoder().decode(data.names).trimEnd().split('\n').map(s=>'|'+fold(s.slice(2)));
        pop=data.pop;return;
      }
      const hits=matches(data.q);
      for(let i=0;i<names.length;i++)hits.add(i,names[i],pop[i]);
      postMessage({id:data.id,ids:hits.ids()});
    };
  }
  let currentQuery;
  function deliver({id,ids}){
    if(id!==request||!reply)return;
    const callback=reply;
    reply=null;
    callback(ids.map(place));
  }
  // Restricted browsers can block worker creation. Scan in short chunks
  // only on that path, and abandon a stale query at the next yield.
  async function localSearch(q,id){
    const hits=matches(q),max=rows.length/5;
    for(let i=0;i<max&&request===id;i++){
      const end=i+1===max?ringsStart:textStart+rows[i*5+8];
      const label=decoder.decode(bytes.subarray(textStart+rows[i*5+3]+2,end-1));
      hits.add(i,'|'+fold(label),rows[i*5+2]);
      if(i%4096===4095)await new Promise(r=>setTimeout(r,0));
    }
    deliver({id,ids:hits.ids()});
  }
  function search(q,callback){
    request++;reply=null;
    const key=fold(q);
    if(key.length<2)return;
    if(pending){
      const id=request;
      return load().then(()=>{if(request===id)return search(q,callback)});
    }
    if(!rows){callback([]);return}
    currentQuery=key;reply=callback;
    if(worker===false)return localSearch(key,request);
    if(!worker){
      let url;
      try{
        const src=[fold,matches,'('+searchTask+')()'].join('\n');
        url=URL.createObjectURL(new Blob([src],{type:'text/javascript'}));
        worker=new Worker(url);
      }catch{worker=false}
      finally{if(url)URL.revokeObjectURL(url)}
      if(!worker)return localSearch(key,request);
      const names=bytes.slice(textStart,ringsStart),pop=new Uint32Array(rows.length/5);
      for(let i=0;i<pop.length;i++)pop[i]=rows[i*5+2];
      worker.onerror=()=>{
        if(!worker)return;
        worker.terminate();worker=false;
        if(reply)localSearch(currentQuery,request);
      };
      worker.onmessage=({data})=>{if(worker)deliver(data)};
      worker.postMessage({names,pop},[names.buffer,pop.buffer]);
    }
    worker.postMessage({id:request,q:key});
  }
  function dry(lat,lon){
    return (CityCoast.shore(lat,lon)??1)>=.56;
  }
  return {get ready(){return load()},get pending(){return pending},near,search,dry};
})();
