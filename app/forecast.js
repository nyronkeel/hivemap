'use strict';
// NOAA / NCEP GFS atmospheric forecasts, 0.5 degrees. Data and documentation:
// https://registry.opendata.aws/noaa-gfs-bdp-pds/
// https://www.nco.ncep.noaa.gov/pmb/docs/grib2/grib2_doc/grib2_temp5-3.shtml
// https://www.nco.ncep.noaa.gov/pmb/docs/grib2/grib2_doc/grib2_temp7-3.shtml
// Each field is west-to-east starting at 0 E, north-to-south starting at 90 N.
// Cloud fractions are normalized to 0..1, wind at 700 hPa is in m/s.
const Forecast = (() => {
  const hour=3600000, width=720, height=361, n=width*height;
  const cloudFields=[
    ['low',   'LCDC:low cloud layer',  6,3,214],
    ['mid',   'MCDC:middle cloud layer',6,4,224],
    ['high',  'HCDC:high cloud layer', 6,5,234],
    ['total', 'TCDC:entire atmosphere',6,1,10]
  ];
  const fields=[
    ...cloudFields,
    ['u',     'UGRD:700 mb',           2,2,100],
    ['v',     'VGRD:700 mb',           2,3,100]
  ];
  function check(condition){
    if (!condition) throw Error('Unsupported or incomplete NOAA GFS data');
  }
  function unpack(data, field, run, time, values=new Float32Array(n)){
    // Strict subset of GRIB2: regular 0.5° GFS grid, instantaneous data, no
    // missing samples, complex packing with first- or second-order differences.
    const d=new DataView(data.buffer,data.byteOffset,data.byteLength);
    const u16=i=>d.getUint16(i), u32=i=>d.getUint32(i);
    const signed=i=>u16(i)&32768?32768-u16(i):u16(i);
    check(u32(0)===0x47524942 && data[7]===2 && u32(8)===0 &&
          u32(12)===data.length && u32(data.length-4)===0x37373737);
    const sections=[];
    let pos=16;
    while(pos<data.length-4){
      const size=u32(pos);
      check(size>=5 && pos+size<=data.length-4);
      sections[data[pos+4]]=pos;
      pos+=size;
    }
    const [,id,,grid,prod,pack,bitmap,payload]=sections;
    check(id && grid && prod && pack && bitmap && payload);
    check(Date.UTC(u16(id+12),data[id+14]-1,data[id+15],data[id+16],data[id+17])===run);
    check(u16(grid+12)===0 && u32(grid+30)===width && u32(grid+34)===height &&
          u32(grid+46)===90000000 && u32(grid+50)===0 &&
          u32(grid+63)===500000 && u32(grid+67)===500000 && data[grid+71]===0);
    check(u16(prod+7)===0 && data[prod+9]===field[2] && data[prod+10]===field[3] &&
          data[prod+22]===field[4] && data[prod+17]===1 && run+u32(prod+18)*hour===time);
    if(field[2]===2)check(u32(prod+24)===70000);
    check(u32(pack+5)===n && u16(pack+9)===3 && data[pack+22]===0 && data[bitmap+5]===255);
    const groups=u32(pack+31), order=data[pack+47], octets=data[pack+48];
    check(groups>0 && groups<=n && (order===1||order===2) && octets>0 && octets<=3);
    const ref=d.getFloat32(pack+11), binary=2**signed(pack+15);
    const decimal=10**(-signed(pack+17))*(field[2]===6?.01:1);
    let bit=(payload+5)*8;
    const end=(data.length-4)*8;
    function bits(count){
      check(count<=24 && bit+count<=end);
      if(!count)return 0;
      // The four GRIB trailer bytes guarantee a readable word even at
      // the last sample. At most 24 bits + 7 offset bits are needed.
      const value=u32(bit>>>3)>>>(32-(bit&7)-count);
      bit+=count;
      return value&((1<<count)-1);
    }
    function list(count){
      const values=new Uint32Array(groups);
      for(let i=0;i<groups;i++)values[i]=bits(count);
      bit=(bit+7)&~7;
      return values;
    }
    for(let i=0;i<order;i++)values[i]=bits(8*octets);
    const sign=bits(1), minDiff=(sign?-1:1)*bits(8*octets-1);
    const refs=list(data[pack+19]), widths=list(data[pack+36]), sizes=list(data[pack+46]);
    // The encoder writes dummy values for the first 'order' positions.
    // Restore those positions from the initial descriptors and invert differences.
    let index=0;
    for(let g=0;g<groups;g++){
      const count=g===groups-1?u32(pack+42):u32(pack+37)+data[pack+41]*sizes[g];
      const width=data[pack+35]+widths[g];
      check(index+count<=n);
      for(let k=0;k<count;k++,index++){
        const delta=bits(width)+refs[g]+minDiff;
        if(index<order)continue;
        values[index]=delta+values[index-1]+(order===2?values[index-1]-values[index-2]:0);
      }
    }
    check(index===n && end-bit<8);
    for(let i=0;i<n;i++){
      const v=(ref+binary*values[i])*decimal;
      if(field[2]===6){
        check(v>=-.002 && v<=1.002);
        values[i]=Math.max(0,Math.min(1,v));
      }else{
        check(Math.abs(v)<230);
        values[i]=v;
      }
    }
    return values;
  }

  // The six fields in weather.grib2 come from gfs.t00z.pgrb2.0p50.f003.
  function localForecast(buffer){
    const run=Date.UTC(2026,11,15,0),time=run+3*hour;
    if(!buffer){
      // Copy the standalone document's lazy entries before posting them
      // to the worker. Base64 decoding still happens off the UI thread.
      const snapshot=globalThis.weatherSnapshot;
      check(snapshot?.length===fields.length);
      return {run,time,records:snapshot.slice()};
    }
    const view=new DataView(buffer);
    let offset=0;
    const records=fields.map(()=>{
      check(offset+16<=buffer.byteLength);
      const size=view.getUint32(offset+12);
      check(size>=20&&size<=550000&&offset+size<=buffer.byteLength);
      const packet=new Uint8Array(buffer,offset,size);
      offset+=size;
      return packet;
    });
    check(offset===buffer.byteLength);
    return {run,time,records};
  }
  function recordBytes(packet){
    if(typeof packet!=='string')return packet;
    if(Uint8Array.fromBase64)return Uint8Array.fromBase64(packet);
    const text=atob(packet),out=new Uint8Array(text.length);
    for(let i=0;i<out.length;i++)out[i]=text.charCodeAt(i);
    return out;
  }
  function cached(buffer){
    const {run,time,records}=localForecast(buffer);
    const out={run,time,width,height};
    for(let i=0;i<fields.length;i++){
      out[fields[i][0]]=unpack(recordBytes(records[i]),fields[i],run,time);
    }
    return out;
  }

  // The renderer only samples RGBA8 and RG8. Reuse one float scratch grid
  // across the four cloud and two wind records.
  async function decode({run,time,records},signal,cooperative){
    check(records.length===fields.length);
    const bands=new Uint8Array(n*4),wind=new Uint8Array(n*2),values=new Float32Array(n);
    for(let i=0;i<records.length;i++){
      if(cooperative){
        if(globalThis.scheduler?.yield)await globalThis.scheduler.yield();
        else await new Promise(done=>setTimeout(done,0));
        if(signal?.aborted)throw signal.reason;
      }
      unpack(recordBytes(records[i]),fields[i],run,time,values);
      if(i<4){
        for(let k=0;k<n;k++)bands[k*4+i]=Math.round(255*values[k]);
      }else{
        for(let k=0;k<n;k++)wind[k*2+i-4]=Math.max(0,Math.min(255,Math.round(values[k]+128)));
      }
    }
    return {run,time,width,height,bands,wind};
  }

  // A single short-lived decoder works in file://, the standalone document
  // and HTTP. Keep the compressed inputs available for a blocked worker or
  // a startup failure, and transfer ownership of the much larger outputs.
  function prepare(job,signal){
    if(signal?.aborted)return Promise.reject(signal.reason);
    if(typeof Worker==='undefined')return decode(job,signal,true);
    return new Promise((resolve,reject)=>{
      let worker,url,timer,done=false;
      const abort=()=>finish(null,signal.reason);
      function finish(result,error){
        if(done)return;
        done=true;
        signal?.removeEventListener('abort',abort);
        clearTimeout(timer);
        worker?.terminate();
        if(url)URL.revokeObjectURL(url);
        if(signal?.aborted||error)reject(error);
        else resolve(result||decode(job,signal,true));
      }
      try{
        const code=`'use strict';
          const hour=${hour},width=${width},height=${height},n=${n},fields=${JSON.stringify(fields)};
          ${check}
          ${unpack}
          ${recordBytes}
          ${decode}
          self.onmessage=async({data})=>{
            try{
              const out=await decode(data);
              self.postMessage(out,[out.bands.buffer,out.wind.buffer]);
            }catch(error){self.postMessage({error:String(error.message||error)})}
          };`;
        url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
        worker=new Worker(url,{name:'Hive Map GFS'});
        worker.onmessage=({data})=>finish(data,data.error?Error(data.error):null);
        worker.onerror=event=>{event.preventDefault();finish()};
        worker.onmessageerror=()=>finish();
        signal?.addEventListener('abort',abort,{once:true});
        timer=setTimeout(()=>finish(),8000);
        worker.postMessage(job);
      }catch{finish()}
    });
  }

  async function cachedAsync(signal,buffer){
    if(signal?.aborted)throw signal.reason;
    return prepare(localForecast(buffer),signal);
  }

  // NOAA NODD publishes one GFS model through independent storage providers.
  // Use Google's JSON download API because the XML endpoint lacks CORS.
  const mirrors=[
    key=>'https://noaa-gfs-bdp-pds.s3.amazonaws.com/'+key,
    key=>'https://storage.googleapis.com/storage/v1/b/global-forecast-system/o/'+encodeURIComponent(key)+'?alt=media'
  ];
  function cycle(time,now=Date.now()){
    // Allow time to publish a cycle. f000 lacks the forecast cloud fields.
    const run=Math.floor(Math.min(time-3*hour,now-5*hour)/(6*hour))*6*hour;
    return run>=Date.UTC(2021,2,22,12)&&time<=run+384*hour&&time%(3*hour)===0?run:null;
  }
  async function bytes(url,signal,start,end){
    const range=start!=null;
    const res=await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
      headers:range?{Range:'bytes='+start+'-'+end}:{}});
    const size=Number(res.headers.get('content-length'));
    // Ignore full responses to range requests before touching the parent
    // object (over 150 MB). An index is about 40 kB. A range is <=1.1 MB.
    if(!Number.isSafeInteger(size)||size<=0||
       (range?res.status!==206||size!==end-start+1:res.status!==200||size>120000)){
      await res.body?.cancel();
      throw Error('NOAA GFS · HTTP '+res.status);
    }
    // The browser may transparently inflate an encoded body. Cap the
    // decoded bytes too, independently of the transport's length header.
    const data=new Uint8Array(size),reader=res.body.getReader();
    let offset=0;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(offset+value.length>size){
        await reader.cancel();
        throw Error('Oversized GFS response');
      }
      data.set(value,offset);offset+=value.length;
    }
    check(offset===size);
    return data;
  }
  async function load(url,run,time,signal){
    const date=new Date(run).toISOString(),day=date.slice(0,10).replace(/-/g,''),cycle=date.slice(11,13);
    const lead=(time-run)/hour;
    const path='gfs.'+day+'/'+cycle+'/atmos/gfs.t'+cycle+'z.pgrb2.0p50.f'+String(lead).padStart(3,'0');
    const index=new TextDecoder().decode(await bytes(url(path+'.idx'),signal)).split(/\r?\n/);
    const ranges=[];
    fields.forEach(([,name],field)=>{
      const key=':d='+day+cycle+':'+name+':'+lead+' hour fcst:';
      const i=index.findIndex(line=>line.includes(key));
      check(i>=0&&index[i+1]);
      const start=Number(index[i].split(':')[1]),stop=Number(index[i+1].split(':')[1]);
      check(Number.isSafeInteger(start)&&Number.isSafeInteger(stop)&&start>=0&&
        stop-start>=20&&stop-start<=550000);
      // U and V are usually consecutive. Never fetch the average cloud
      // fields between instantaneous records just to join two ranges.
      const previous=ranges.at(-1);
      if(previous?.stop===start&&stop-previous.start<=1100000){
        previous.stop=stop;
        previous.parts.push({field,start,stop});
      }else ranges.push({start,stop,parts:[{field,start,stop}]});
    });
    const records=[];
    for(let i=0;i<ranges.length;i+=2){
      await Promise.all(ranges.slice(i,i+2).map(async range=>{
        const data=await bytes(url(path),signal,range.start,range.stop-1);
        for(const {field,start,stop} of range.parts)
          records[field]=data.subarray(start-range.start,stop-range.start);
      }));
    }
    return prepare({run,time,records},signal);
  }
  async function fetchAt(time,signal){
    const run=cycle(time);
    if(run===null)throw Error('Outside NOAA GFS range');
    // Re-read the index on each mirror. Do not mix offsets, records or
    // timestamps. Abort the sibling request before switching providers.
    for(const mirror of mirrors){
      const controller=new AbortController(),abort=()=>controller.abort();
      if(signal?.aborted)throw signal.reason;
      signal?.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(abort,10000);
      try{return await load(mirror,run,time,controller.signal)}
      catch(error){if(signal?.aborted||mirror===mirrors.at(-1))throw error}
      finally{
        clearTimeout(timer);
        signal?.removeEventListener('abort',abort);
        abort();
      }
    }
  }
  return Object.freeze({cached,cachedAsync,fetchAt,cycle});
})();
