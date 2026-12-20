'use strict';
// Same one-arcminute mask as the underlying terrain. Retain only the
// horizontal transitions. A city tile needs a few hundred lookups at most.
const CityCoast=(()=>{
  let rows,edges;
  const ready=(async()=>{
    const source=globalThis.cityChannels;
    globalThis.cityChannels=null;
    const gzip=Uint8Array.fromBase64?Uint8Array.fromBase64(source):Uint8Array.from(atob(source),c=>c.charCodeAt(0));
    const stream=new Blob([gzip]).stream().pipeThrough(new DecompressionStream('gzip'));
    const raw=await new Response(stream).arrayBuffer(),bytes=new Uint8Array(raw),header=new DataView(raw);
    const count=header.getUint32(4,true);
    if(header.getUint16(0,true)!==21600||header.getUint16(2,true)!==10800||count>bytes.length)throw Error('Invalid coast data');
    const starts=new Uint32Array(10801),points=new Uint16Array(count);
    let offset=8,k=0,start=performance.now();
    for(let y=0;y<10800;y++){
      starts[y]=k;
      let x=-1;
      while(bytes[offset]){
        let delta=0,shift=0,b;
        do{
          b=bytes[offset++];
          delta|=(b&127)<<shift;
          shift+=7;
        }while(b&128&&shift<21);
        x+=delta;
        if(!delta||x>=21600||b&128)throw Error('Invalid coast edge');
        points[k++]=x;
      }
      offset++;
      if(y%512===511&&performance.now()-start>4){
        await new Promise(resolve=>setTimeout(resolve,0));
        start=performance.now();
      }
    }
    starts[10800]=k;
    if(offset!==bytes.length||k!==count)throw Error('Incomplete coast data');
    edges=points;rows=starts;
  })().catch(error=>{console.warn('Coast index unavailable',error)});
  function after(x,y){
    let left=rows[y],right=rows[y+1];
    while(left<right){
      const mid=(left+right)>>>1;
      if(edges[mid]<=x)left=mid+1;else right=mid;
    }
    return left;
  }
  const valid=(lat,lon)=>rows&&Number.isFinite(lat+lon)&&Math.abs(lat)<=90;
  const column=lon=>((lon%360)+540)%360*60;
  const clampRow=y=>Math.max(0,Math.min(10799,y));
  function dry(lat,lon){
    if(!valid(lat,lon))return;
    const y=clampRow(Math.floor((90-lat)*60));
    return ((after(column(lon),y)-rows[y])&1)===1;
  }
  // Quadratic B-spline at the original cell centres. A single cell keeps
  // 9/16 coverage at its centre, preserving even one-cell islands and ponds.
  function shore(lat,lon){
    if(!valid(lat,lon))return;
    const x=column(lon),y=(90-lat)*60,i=Math.floor(x),j=Math.floor(y);
    const u=x-i,v=y-j;
    function scan(r){
      r=clampRow(r);
      const k=after(i,r),mid=(k-rows[r])&1;
      const l=i===0?(rows[r+1]-rows[r])&1:mid^Number(k>rows[r]&&edges[k-1]===i);
      const h=i===21599?Number(edges[rows[r]]===0&&rows[r]<rows[r+1]):
        mid^Number(k<rows[r+1]&&edges[k]===i+1);
      return mid+.5*((l-mid)*(1-u)*(1-u)+(h-mid)*u*u);
    }
    const mid=scan(j);
    return mid+.5*((scan(j-1)-mid)*(1-v)*(1-v)+(scan(j+1)-mid)*v*v);
  }
  // Each RGBA texel covers 6 columns by 2 rows plus a one-cell halo.
  // Store six such strips side by side below the existing height window.
  // Reading one texel recovers the complete 3x3 stencil, even at seams.
  function pack(buffer,x,y,start,end){
    if(!rows)return;
    const strip=new Uint8Array(1202);
    const origin=(x*600+21599)%21600;
    for(let j=start-1;j<=end;j++){
      const r=clampRow(y*600+j);
      let a=origin,k=after(a,r),p=0;
      while(p<1202){
        const b=k<rows[r+1]?edges[k]:21600;
        const next=p+b-a;
        strip.fill((k-rows[r])&1,p,next);
        p=next;a=b;k++;
        if(a===21600){a=0;k=after(0,r)}
      }
      const prev=j>=start+1,following=j<end-1;
      for(let i=0,t=(j>>1)*800+1+(j&1);i<1200;i+=6,t+=4){
        const byte=strip[i]|strip[i+1]<<1|strip[i+2]<<2|strip[i+3]<<3|
          strip[i+4]<<4|strip[i+5]<<5|strip[i+6]<<6|strip[i+7]<<7;
        if(j>=start&&j<end)buffer[t]=byte;
        if(j&1){if(following)buffer[t+798]=byte}
        else if(prev)buffer[t-798]=byte;
      }
    }
  }
  return {ready,dry,shore,pack,get available(){return !!rows}};
})();
